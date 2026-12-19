import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.ts';
import { resolveConfigForUser } from '../configResolver.ts';
import { resolveProviderXpForUser } from '../thirdParty.ts';
import { executeAtomicLedgerMutation } from '../ledger.ts';
import { recordPlatformFinanceEvent } from '../finance.ts';
import { verifyCpxSignature } from '../security.ts';
import { evaluatePerkForUser, recordUserCheckin } from '../perks.ts';
import { computeProfileCompleteness, evaluateSurveyForUser, parseDemographics } from '../profiling.ts';
import { checkReferralOverlap, recordSecurityEventAndEvaluateRisk } from '../fraud.ts';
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

export const platformSSRouter = Router();

// Guard: only execute SocialSurveys routes when platformId === 'ss'
function requireSS(req: RequestWithContext, res: any, next: any) {
  if (req.platformId !== 'ss') {
    return sendError(res, req, 404, 'ROUTE_NOT_ENABLED', 'This endpoint is specific to SocialSurveys (ss).');
  }
  return next();
}

function platformGateUnlessCallback(req: RequestWithContext, res: any, next: any) {
  if (!req.path.startsWith('/v1/') || req.path === '/v1/callbacks/cpx') {
    return next();
  }
  return requirePlatformClient(req, res, next);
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
  const bonus = Math.floor((earnedAmount * resolved.effective.rates.referralPct) / 100);
  if (bonus <= 0) return;

  const refTx = await executeAtomicLedgerMutation({
    platformId,
    userId: user.referred_by,
    txType: 'referral_bonus',
    amount: bonus,
    referenceType: 'referral_commission',
    referenceId,
    idempotencyKey: `ref_${referenceId}`,
    metadata: { sourceUserId: userId, pct: resolved.effective.rates.referralPct },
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
      note: `Referral commission (${resolved.effective.rates.referralPct}% — Referrals -P${bonus} → Users +P${bonus})`,
      idempotencyKey: `fin_ref_${referenceId}`,
      metadata: { sourceUserId: userId, pct: resolved.effective.rates.referralPct },
    });
  }
}

// Recommended Surveys with resolved boost and profile targeting optimization applied
platformSSRouter.get('/v1/surveys', requirePlatformContext, requireSS, requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;

    const user = (await db
      .prepare(`SELECT level, demographics, profile_completeness_pct, onboarding_completed FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { level: number; demographics: string; profile_completeness_pct: number; onboarding_completed?: number } | undefined;
    const platRow = (await db
      .prepare(`SELECT onboarding_enabled, onboarding_survey_id FROM platforms WHERE id = ?`)
      .get(platformId)) as { onboarding_enabled?: number; onboarding_survey_id?: string | null } | undefined;

    const onboardingSurveyActive =
      platRow?.onboarding_enabled && platRow?.onboarding_survey_id && (user?.onboarding_completed ?? 1) === 0
        ? await db.prepare(`SELECT 1 FROM internal_surveys WHERE id = ? AND is_active = 1`).get(platRow.onboarding_survey_id)
        : undefined;
    const inOnboarding = Boolean(
      platRow?.onboarding_enabled &&
        platRow?.onboarding_survey_id &&
        (user?.onboarding_completed ?? 1) === 0 &&
        onboardingSurveyActive
    );

    const resolved = await resolveConfigForUser(platformId, userId, user?.level ?? 1);
    if (inOnboarding || resolved.effective.displaySettings['feature.3p_surveys']?.type === 'hidden') {
      return sendOk(res, req, []);
    }

    const riskRow = (await db
      .prepare(`SELECT risk_score FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
      .get(platformId, userId)) as { risk_score: number } | undefined;

    const boostPct = resolved.effective.boost.pct;
    const demographics = parseDemographics(user?.demographics);
    const completenessPct = Number(user?.profile_completeness_pct ?? computeProfileCompleteness(demographics));
    const riskScore = Number(riskRow?.risk_score ?? 0);

    const rows = (await db
      .prepare(`
        SELECT s.*
        FROM surveys s
        WHERE s.platform_id = ? AND s.is_active = 1
          AND NOT EXISTS (
            SELECT 1 FROM ledger_transactions l
            WHERE l.platform_id = s.platform_id
              AND l.user_id = ?
              AND l.reference_type = 'internal_survey'
              AND l.reference_id = s.id
          )
        ORDER BY s.created_at ASC
      `)
      .all(platformId, userId)) as Array<Record<string, unknown>>;

    const evaluated = rows
      .map((s) =>
        evaluateSurveyForUser({
          surveyRow: s,
          demographics,
          completenessPct,
          riskScore,
          boostPct,
        })
      )
      .filter((item) => item.eligible)
      .sort((a, b) => b.matchScore - a.matchScore);

    return sendOk(
      res,
      req,
      evaluated.map((item) => item.survey)
    );
  } catch (err) {
    return next(err);
  }
});

// Internal / Simulated Survey Completion (applies resolved boost & records idempotent ledger credit)
platformSSRouter.post(
  '/v1/surveys/:surveyId/complete',
  requirePlatformContext,
  requireSS,
  requireUserAuth,
  rateLimitPlatform('survey_complete', 20),
  async (req: RequestWithContext, res, next) => {
    try {
      const platformId = req.platformId!;
      const userId = req.userClaims!.sub;
      const { surveyId } = req.params;

      const survey = (await db
        .prepare(`SELECT * FROM surveys WHERE platform_id = ? AND id = ? AND is_active = 1`)
        .get(platformId, surveyId)) as Record<string, unknown> | undefined;

      if (!survey) {
        return sendError(res, req, 404, 'SURVEY_NOT_FOUND', 'Survey not found or inactive.');
      }

      const user = (await db
        .prepare(`SELECT level, demographics, profile_completeness_pct, onboarding_completed FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as { level: number; demographics: string; profile_completeness_pct: number; onboarding_completed?: number };
      const platRow = (await db
        .prepare(`SELECT onboarding_enabled, onboarding_survey_id FROM platforms WHERE id = ?`)
        .get(platformId)) as { onboarding_enabled?: number; onboarding_survey_id?: string | null } | undefined;
      const onboardingSurveyActive =
        platRow?.onboarding_enabled && platRow?.onboarding_survey_id && (user?.onboarding_completed ?? 1) === 0
          ? await db.prepare(`SELECT 1 FROM internal_surveys WHERE id = ? AND is_active = 1`).get(platRow.onboarding_survey_id)
          : undefined;
      const inOnboarding = Boolean(
        platRow?.onboarding_enabled &&
          platRow?.onboarding_survey_id &&
          (user?.onboarding_completed ?? 1) === 0 &&
          onboardingSurveyActive
      );
      if (inOnboarding) {
        return sendError(res, req, 403, 'ONBOARDING_REQUIRED', 'Complete your onboarding survey before accessing other surveys.');
      }

      const riskRow = (await db
        .prepare(`SELECT risk_score FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
        .get(platformId, userId)) as { risk_score: number } | undefined;

      const demographics = parseDemographics(user.demographics);
      const completenessPct = Number(user.profile_completeness_pct ?? computeProfileCompleteness(demographics));
      const resolved = await resolveConfigForUser(platformId, userId, user.level);
      const gate3p = resolved.effective.displaySettings['feature.3p_surveys'];
      if (gate3p?.type === 'hidden' || gate3p?.type === 'disabled') {
        return sendError(res, req, 422, 'FEATURE_DISABLED', gate3p.unlockRequirement || '3P surveys are currently unavailable.');
      }
      const targetingCheck = evaluateSurveyForUser({
        surveyRow: survey,
        demographics,
        completenessPct,
        riskScore: Number(riskRow?.risk_score ?? 0),
        boostPct: resolved.effective.boost.pct,
      });

      if (!targetingCheck.eligible) {
        return sendError(
          res,
          req,
          403,
          'SURVEY_TARGETING_MISMATCH',
          targetingCheck.inactivityReason || 'You do not match the demographic targeting rules for this survey.'
        );
      }

      const baseReward = Number(survey.base_reward);
      const boostedReward = Math.round(baseReward * (1 + resolved.effective.boost.pct / 100));
      const exp = Number(survey.base_exp);

      const tx = await executeAtomicLedgerMutation({
        platformId,
        userId,
        txType: 'survey_credit',
        amount: boostedReward,
        xpDelta: exp,
        referenceType: 'internal_survey',
        referenceId: surveyId,
        idempotencyKey: `survey_${userId}_${surveyId}`,
        metadata: { baseReward, boostPct: resolved.effective.boost.pct, source: resolved.effective.boost.source },
      });

      if (!tx.duplicate) {
        if (boostedReward > 0 || baseReward > 0) {
          const baseP = Math.max(0, Math.round(baseReward));
          const boostBonusP = Math.max(0, boostedReward - baseP);
          const platformShareP = baseP;
          const grossReceivableP = baseP + platformShareP;
          const poolDeltas: Record<string, number> = { users: boostedReward };
          if (baseP > 0) poolDeltas.third_party = -baseP;
          if (boostBonusP > 0) poolDeltas.booster = -boostBonusP;

          await recordPlatformFinanceEvent({
            platformId,
            entryType: 'third_party_revenue',
            category: 'catalog_survey',
            masterDeltaP: 0,
            userDeltaP: boostedReward,
            platformEarnedP: platformShareP,
            poolDeltas,
            userId,
            referenceType: 'internal_survey',
            referenceId: surveyId,
            note:
              boostBonusP > 0
                ? `Catalog 3P survey: ${String(survey.title)} (3P -P${baseP}, Booster -P${boostBonusP} → Users +P${boostedReward}; 3P Receivable +P${grossReceivableP})`
                : `Catalog 3P survey: ${String(survey.title)} (3P -P${baseP} → Users +P${boostedReward}; 3P Receivable +P${grossReceivableP})`,
            idempotencyKey: `fin_survey_${userId}_${surveyId}`,
            metadata: {
              baseReward,
              boostedReward,
              boostBonusP,
              boostPct: resolved.effective.boost.pct,
              platformShareP,
              grossReceivableP,
              splitSource: '3p_buffer_pending_settlement',
            },
          });
        }
        await recordSecurityEventAndEvaluateRisk({
          req,
          platformId,
          userId,
          eventType: 'survey_complete',
          profileCountryCode: demographics.countryCode,
          metadata: { surveyId, boostedReward },
        });
        await creditReferralIfApplicable(platformId, userId, boostedReward, `survey_${userId}_${surveyId}`);
      }

      return sendOk(res, req, {
        creditedReward: tx.duplicate ? 0 : boostedReward,
        creditedExp: tx.duplicate ? 0 : exp,
        duplicate: tx.duplicate,
        balance: tx.balanceAfter,
        xp: tx.xpAfter,
        level: tx.levelAfter,
      });
    } catch (err) {
      return next(err);
    }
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
    return sendOk(res, req, evaluated);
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
  requireTurnstileIfEnabled,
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
        return sendError(res, req, 400, 'PERK_NOT_STARTED', 'This incentive is not active yet.');
      }

      if (perk.expires_at && new Date(String(perk.expires_at)).getTime() <= Date.now()) {
        return sendError(res, req, 400, 'PERK_EXPIRED', 'This incentive has expired.');
      }

      const existingClaim = (await db
        .prepare(`SELECT claimed_at FROM user_perk_progress WHERE platform_id = ? AND user_id = ? AND perk_id = ?`)
        .get(platformId, userId, perkId)) as { claimed_at: string | null } | undefined;

      if (existingClaim?.claimed_at) {
        return sendError(res, req, 409, 'ALREADY_CLAIMED', 'You have already claimed this incentive.');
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
          evaluation.lockReason || 'Complete all requirements before claiming this incentive.'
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
        await recordSecurityEventAndEvaluateRisk({
          req,
          platformId,
          userId,
          eventType: 'perk_claim',
          metadata: { perkId, slug: perk.slug, reward },
        });
      }

      return sendOk(res, req, {
        removedPerkId: perkId,
        creditedReward: tx.duplicate ? 0 : reward,
        creditedExp: tx.duplicate ? 0 : exp,
        balance: tx.balanceAfter,
        xp: tx.xpAfter,
        level: tx.levelAfter,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Live Leaderboard (Ranked by Lifetime Earnings)
platformSSRouter.get('/v1/leaderboard', requirePlatformContext, requireSS, requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const currentUserId = req.userClaims!.sub;

    const rankedUsers = (await db
      .prepare(`
        WITH earned AS (
          SELECT
            user_id,
            COALESCE(SUM(
              CASE
                WHEN tx_type IN ('survey_credit', 'perk_credit', 'level_reward', 'referral_bonus') AND amount > 0 THEN amount
                WHEN tx_type = 'admin_adjust' AND amount > 0 THEN amount
                ELSE 0
              END
            ), 0) AS ledger_earned,
            COALESCE(SUM(
              CASE
                WHEN tx_type = 'survey_credit' AND reference_type IN ('internal_survey', 'cpx_postback') THEN 1
                ELSE 0
              END
            ), 0) AS catalog_surveys_completed
          FROM ledger_transactions
          WHERE platform_id = ?
          GROUP BY user_id
        ),
        internal_done AS (
          SELECT
            user_id,
            COUNT(*) AS internal_surveys_completed
          FROM internal_survey_completions
          WHERE platform_id = ? AND outcome = 'completed'
          GROUP BY user_id
        )
        SELECT
          u.id,
          u.username,
          u.balance,
          u.xp,
          u.level,
          CASE
            WHEN COALESCE(e.ledger_earned, 0) > u.balance THEN COALESCE(e.ledger_earned, 0)
            ELSE u.balance
          END AS lifetime_earnings,
          (COALESCE(e.catalog_surveys_completed, 0) + COALESCE(idn.internal_surveys_completed, 0)) AS surveys_completed
        FROM platform_users u
        LEFT JOIN earned e ON e.user_id = u.id
        LEFT JOIN internal_done idn ON idn.user_id = u.id
        WHERE u.platform_id = ? AND u.status = 'active'
        ORDER BY lifetime_earnings DESC, u.xp DESC, u.created_at ASC
      `)
      .all(platformId, platformId, platformId)) as Array<{
        id: string;
        username: string;
        balance: number;
        xp: number;
        level: number;
        lifetime_earnings: number;
        surveys_completed: number;
      }>;

    const topEntries = rankedUsers.slice(0, 50).map((u, idx) => ({
      rank: idx + 1,
      username: u.username,
      earnings: `P${Number(u.lifetime_earnings ?? 0).toLocaleString()}`,
      lifetimeEarnings: Number(u.lifetime_earnings ?? 0),
      currentBalance: Number(u.balance ?? 0),
      surveysCompleted: Number(u.surveys_completed ?? 0),
      level: Number(u.level ?? 1),
      xp: Number(u.xp ?? 0),
      isUser: u.id === currentUserId,
    }));

    const currentIdx = rankedUsers.findIndex((u) => u.id === currentUserId);
    const currentRow = currentIdx >= 0 ? rankedUsers[currentIdx] : undefined;
    const formattedUserLifetime = currentRow ? `P${Number(currentRow.lifetime_earnings ?? 0).toLocaleString()}` : 'P0';

    return sendOk(res, req, {
      userRank: {
        global: currentIdx >= 0 ? `#${currentIdx + 1}` : 'Unranked',
        weekly: formattedUserLifetime,
        lifetimeEarnings: formattedUserLifetime,
        surveysCompleted: currentRow ? Number(currentRow.surveys_completed ?? 0) : 0,
        ratio: currentRow && Number(currentRow.surveys_completed ?? 0) > 0
          ? (Number(currentRow.lifetime_earnings) / Math.max(1, Number(currentRow.surveys_completed))).toFixed(0)
          : '—',
      },
      entries: topEntries,
    });
  } catch (err) {
    return next(err);
  }
});

// Persistent Global Chat
platformSSRouter.get('/v1/chat', requirePlatformContext, requireSS, requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const rows = (await db
      .prepare(`
        SELECT id, user_id, sender_name, body, created_at
        FROM chat_messages
        WHERE platform_id = ? AND room = 'global' AND is_deleted = 0
        ORDER BY created_at DESC LIMIT 50
      `)
      .all(req.platformId!)) as Array<{ id: string; user_id: string | null; sender_name: string; body: string; created_at: string }>;

    const ordered = rows.reverse().map((m) => ({
      id: m.id,
      user: m.sender_name,
      isSelf: m.user_id === req.userClaims!.sub,
      text: m.body,
      time: new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    }));

    return sendOk(res, req, ordered);
  } catch (err) {
    return next(err);
  }
});

platformSSRouter.post('/v1/chat', requirePlatformContext, requireSS, requireUserAuth, async (req: RequestWithContext, res, next) => {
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
