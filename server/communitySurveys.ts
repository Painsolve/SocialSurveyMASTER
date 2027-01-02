import crypto from 'node:crypto';
import { resolveConfigForUser } from './configResolver.ts';
import { db, writeAuditLog } from './db.ts';
import { recordPlatformFinanceEvent } from './finance.ts';
import { executeAtomicLedgerMutation } from './ledger.ts';
import { checkTextAgainstBlocklist } from './moderation.ts';
import {
  containsExternalUrl,
  evaluateCommunitySurveyXpCap,
  evaluateSocialRewardEligibility,
  getCurrentWindowBounds,
  getEffectiveSocialConfig,
} from './socialGuardrails.ts';
import type {
  AdminCommunitySurveyDto,
  CommunitySurveyDetailDto,
  CommunitySurveyFlagReason,
  CommunitySurveyHostQuotaDto,
  CommunitySurveyMineDto,
  CommunitySurveyModerationStatus,
  CommunitySurveyQuestionInput,
  CommunitySurveySummaryDto,
  InternalSurveyAnswerFormat,
  SocialEconomyConfig,
} from './types.ts';

export class CommunitySurveyError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const VALID_FLAG_REASONS = new Set<CommunitySurveyFlagReason>([
  'spam',
  'phishing',
  'inappropriate',
  'harassment',
  'other',
]);

export function maskCommunityHandle(username: string | null | undefined): string {
  const clean = (username ?? '').trim();
  if (!clean) return 'Member';
  if (clean.length <= 2) return `${clean[0]}*`;
  if (clean.length <= 4) return `${clean[0]}***${clean[clean.length - 1]}`;
  return `${clean.slice(0, 2)}***${clean.slice(-1)}`;
}

function safeParseJsonArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function safeParseAnswersObject(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

function toModerationStatus(value: unknown): CommunitySurveyModerationStatus {
  if (value === 'flagged' || value === 'hidden' || value === 'removed') return value;
  return 'active';
}

function buildCapNotice(reasonCodes: string[]): string | null {
  if (reasonCodes.includes('cooldown_active')) {
    return 'You are on a short Community Survey XP cooldown right now.';
  }
  if (reasonCodes.includes('daily_completion_cap')) {
    return 'You have reached your daily rewarded Community Survey limit.';
  }
  if (reasonCodes.includes('daily_xp_cap')) {
    return 'You have reached your daily Community Survey XP cap.';
  }
  if (reasonCodes.includes('weekly_xp_cap')) {
    return 'You have reached your weekly Community Survey XP cap.';
  }
  if (reasonCodes.includes('host_daily_cap')) {
    return 'You have reached the daily XP limit from this host.';
  }
  if (reasonCodes.includes('host_total_cap')) {
    return 'You have reached the lifetime XP limit from this host.';
  }
  return null;
}

async function getUserLevelAndStatus(platformId: string, userId: string): Promise<{
  level: number;
  balance: number;
  username: string;
} | null> {
  const row = (await db
    .prepare(`SELECT level, balance, username FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, userId)) as { level?: number; balance?: number; username?: string } | undefined;
  if (!row) return null;
  return {
    level: Number(row.level ?? 1),
    balance: Number(row.balance ?? 0),
    username: String(row.username ?? 'Member'),
  };
}

async function assertCommunitySurveysEnabled(platformId: string, userId: string): Promise<void> {
  const userInfo = await getUserLevelAndStatus(platformId, userId);
  const resolved = await resolveConfigForUser(platformId, userId, userInfo?.level ?? 1);
  const gate = resolved.effective.displaySettings['feature.community_surveys'];
  if (gate?.type === 'hidden' || gate?.type === 'disabled') {
    throw new CommunitySurveyError(
      403,
      'FEATURE_DISABLED',
      gate.unlockRequirement || 'Community Surveys are currently unavailable for your account.'
    );
  }
}

export async function getHostQuotaForUser(
  platformId: string,
  userId: string,
  configOverride?: SocialEconomyConfig
): Promise<CommunitySurveyHostQuotaDto> {
  const config = configOverride ?? (await getEffectiveSocialConfig(platformId));
  const comm = config.communitySurveys;
  const userInfo = await getUserLevelAndStatus(platformId, userId);
  const userLevel = userInfo?.level ?? 1;

  const eligibility = await evaluateSocialRewardEligibility(platformId, userId, config);
  const weekBounds = getCurrentWindowBounds('weekly', config.cadences, new Date());

  const hostedRow = (await db
    .prepare(`
      SELECT COALESCE(COUNT(*), 0) AS cnt
      FROM internal_surveys
      WHERE platform_id = ?
        AND COALESCE(is_community, 0) = 1
        AND COALESCE(is_boosted, 0) = 0
        AND created_by = ?
        AND created_at >= ?
        AND created_at < ?
    `)
    .get(platformId, userId, weekBounds.startIso, weekBounds.endIso)) as { cnt: number } | undefined;

  const freeHostedThisWeek = Number(hostedRow?.cnt ?? 0);
  const freeQuotaRemaining = Math.max(0, comm.freeHostQuotaPerWeek - freeHostedThisWeek);

  let eligibleToHost = eligibility.eligible;
  let ineligibleReason: string | null = null;
  if (!eligibility.eligible) {
    ineligibleReason = 'Your account is currently ineligible to host or earn from Community Surveys.';
  } else if (userLevel < comm.minHostLevel) {
    eligibleToHost = false;
    ineligibleReason = `Reach Level ${comm.minHostLevel} to host Community Surveys (currently Level ${userLevel}).`;
  }

  let capNotice: string | null = null;
  if (!comm.silentCapEnforcement && eligibility.eligible) {
    const xpCheck = await evaluateCommunitySurveyXpCap({
      platformId,
      userId,
      isPaidOrBoosted: false,
      configOverride: config,
    });
    if (xpCheck.capped && xpCheck.awardXp === 0) {
      capNotice = buildCapNotice(xpCheck.reasonCodes);
    }
  }

  return {
    eligibleToHost,
    ineligibleReason,
    minHostLevel: comm.minHostLevel,
    userLevel,
    freeHostQuotaPerWeek: comm.freeHostQuotaPerWeek,
    freeHostedThisWeek,
    freeQuotaRemaining,
    paidHostMinSpendP: comm.paidHostMinSpendP,
    boostRevenuePool: comm.boostRevenuePool,
    maxQuestionsFree: comm.maxQuestionsFree,
    maxQuestionsBoosted: comm.maxQuestionsBoosted,
    maxResponsesFree: comm.maxResponsesFree,
    maxResponsesBoosted: comm.maxResponsesBoosted,
    freeXp: comm.freeXp,
    paidBoostedXp: comm.paidBoostedXp,
    blockExternalUrls: comm.blockExternalUrls,
    silentCapEnforcement: comm.silentCapEnforcement,
    allowSubmitWhenCapped: comm.allowSubmitWhenCapped,
    capNotice,
  };
}

function estimateMinutesFromQuestions(questionCount: number): number {
  return Math.max(1, Math.min(15, Math.ceil(questionCount * 0.5)));
}

function mapSummaryRow(
  row: Record<string, unknown>,
  userId: string,
  config: SocialEconomyConfig,
  handleDisplayMode: 'masked' | 'public_username',
  globalCapEvaluation?: { capped: boolean; awardXp: number }
): CommunitySurveySummaryDto {
  const isBoosted = Boolean(row.is_boosted);
  const hostUsernameRaw = typeof row.host_username === 'string' && row.host_username.trim()
    ? row.host_username.trim()
    : 'Member';
  const hostHandleMasked = maskCommunityHandle(hostUsernameRaw);
  const baseXp = isBoosted ? config.communitySurveys.paidBoostedXp : config.communitySurveys.freeXp;
  const xpRewardPreview =
    !config.communitySurveys.silentCapEnforcement &&
    globalCapEvaluation &&
    globalCapEvaluation.capped &&
    globalCapEvaluation.awardXp === 0
      ? 0
      : baseXp;

  const questionCount = Number(row.question_count ?? 0);
  const hostPublicProfileEnabled =
    handleDisplayMode === 'public_username' &&
    typeof row.host_username === 'string' &&
    Boolean(row.host_username.trim()) &&
    String(row.host_status ?? 'active') === 'active' &&
    Boolean(row.host_public_profile_enabled ?? 1) &&
    String(row.host_risk_status ?? 'clear') !== 'blocked' &&
    String(row.host_review_status ?? 'none') !== 'confirmed_blocked';

  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    isBoosted,
    hostUsername: handleDisplayMode === 'public_username' ? hostUsernameRaw : hostHandleMasked,
    hostHandleMasked,
    hostPublicProfileEnabled,
    isMine: Boolean(row.created_by && String(row.created_by) === userId),
    xpRewardPreview,
    questionCount,
    estimatedMinutes: Number(row.estimated_minutes ?? estimateMinutesFromQuestions(questionCount)),
    completionsCount: Number(row.completions_count ?? 0),
    quota: row.quota != null ? Number(row.quota) : null,
    hasCompleted: Boolean(row.has_completed),
    hasFlagged: Boolean(row.has_flagged),
    moderationStatus: toModerationStatus(row.moderation_status),
    createdAt: String(row.created_at),
  };
}

export async function listCommunitySurveysForUser(
  platformId: string,
  userId: string
): Promise<{
  surveys: CommunitySurveySummaryDto[];
  hostQuota: CommunitySurveyHostQuotaDto;
  handleDisplayMode: 'masked' | 'public_username';
}> {
  await assertCommunitySurveysEnabled(platformId, userId);
  const config = await getEffectiveSocialConfig(platformId);
  const handleDisplayMode = config.activityFeed.handleDisplayMode ?? 'masked';
  const hostQuota = await getHostQuotaForUser(platformId, userId, config);

  const globalCapEvaluation = !config.communitySurveys.silentCapEnforcement
    ? await evaluateCommunitySurveyXpCap({
        platformId,
        userId,
        isPaidOrBoosted: false,
        configOverride: config,
      })
    : undefined;

  const rows = (await db
    .prepare(`
      SELECT
        s.*,
        u.username AS host_username,
        u.status AS host_status,
        COALESCE(u.public_profile_enabled, 1) AS host_public_profile_enabled,
        COALESCE(hr.risk_status, 'clear') AS host_risk_status,
        COALESCE(hfc.review_status, 'none') AS host_review_status,
        (SELECT COUNT(*) FROM internal_survey_questions q WHERE q.survey_id = s.id) AS question_count,
        CASE WHEN EXISTS (
          SELECT 1 FROM internal_survey_completions c WHERE c.survey_id = s.id AND c.user_id = ?
        ) THEN 1 ELSE 0 END AS has_completed,
        CASE WHEN EXISTS (
          SELECT 1 FROM community_survey_flags f WHERE f.survey_id = s.id AND f.reporter_user_id = ?
        ) THEN 1 ELSE 0 END AS has_flagged
      FROM internal_surveys s
      LEFT JOIN platform_users u ON u.id = s.created_by
      LEFT JOIN user_risk_profiles hr ON hr.platform_id = s.platform_id AND hr.user_id = u.id
      LEFT JOIN fraud_cases hfc ON hfc.platform_id = s.platform_id AND hfc.user_id = u.id
      WHERE s.platform_id = ?
        AND COALESCE(s.is_community, 0) = 1
        AND s.is_active = 1
        AND s.moderation_status = 'active'
        AND (s.created_by IS NULL OR s.created_by != ?)
        AND (s.quota IS NULL OR s.completions_count < s.quota)
      ORDER BY
        COALESCE(s.is_boosted, 0) DESC,
        s.created_at DESC
      LIMIT 60
    `)
    .all(userId, userId, platformId, userId)) as Array<Record<string, unknown>>;

  const surveys = rows
    .filter((r) => !r.has_completed)
    .map((r) => mapSummaryRow(r, userId, config, handleDisplayMode, globalCapEvaluation));

  return { surveys, hostQuota, handleDisplayMode };
}

export async function listMyHostedCommunitySurveys(
  platformId: string,
  userId: string
): Promise<CommunitySurveyMineDto[]> {
  await assertCommunitySurveysEnabled(platformId, userId);
  const config = await getEffectiveSocialConfig(platformId);
  const handleDisplayMode = config.activityFeed.handleDisplayMode ?? 'masked';

  const rows = (await db
    .prepare(`
      SELECT
        s.*,
        u.username AS host_username,
        u.status AS host_status,
        COALESCE(u.public_profile_enabled, 1) AS host_public_profile_enabled,
        COALESCE(hr.risk_status, 'clear') AS host_risk_status,
        COALESCE(hfc.review_status, 'none') AS host_review_status,
        (SELECT COUNT(*) FROM internal_survey_questions q WHERE q.survey_id = s.id) AS question_count,
        0 AS has_completed,
        0 AS has_flagged
      FROM internal_surveys s
      LEFT JOIN platform_users u ON u.id = s.created_by
      LEFT JOIN user_risk_profiles hr ON hr.platform_id = s.platform_id AND hr.user_id = u.id
      LEFT JOIN fraud_cases hfc ON hfc.platform_id = s.platform_id AND hfc.user_id = u.id
      WHERE s.platform_id = ?
        AND COALESCE(s.is_community, 0) = 1
        AND s.created_by = ?
      ORDER BY s.created_at DESC
      LIMIT 50
    `)
    .all(platformId, userId)) as Array<Record<string, unknown>>;

  const out: CommunitySurveyMineDto[] = [];
  for (const row of rows) {
    const surveyId = String(row.id);
    const questions = (await db
      .prepare(`
        SELECT id, sort_order, question_text, answer_format, options_json
        FROM internal_survey_questions
        WHERE survey_id = ?
        ORDER BY sort_order ASC
      `)
      .all(surveyId)) as Array<Record<string, unknown>>;

    const completions = (await db
      .prepare(`SELECT answers_json FROM internal_survey_completions WHERE survey_id = ? ORDER BY created_at DESC LIMIT 500`)
      .all(surveyId)) as Array<{ answers_json: string }>;

    const parsedAnswersList = completions.map((c) => safeParseAnswersObject(c.answers_json));

    const results = questions.map((q) => {
      const qId = String(q.id);
      const format: InternalSurveyAnswerFormat = q.answer_format === 'text' ? 'text' : 'single_choice';
      const options = safeParseJsonArray(q.options_json);
      const vals = parsedAnswersList.map((a) => (a[qId] ?? '').trim()).filter(Boolean);

      if (format === 'single_choice') {
        const counts = new Map<string, number>();
        for (const opt of options) counts.set(opt, 0);
        for (const v of vals) {
          counts.set(v, (counts.get(v) ?? 0) + 1);
        }
        const total = vals.length;
        const optionCounts = Array.from(counts.entries()).map(([option, count]) => ({
          option,
          count,
          pct: total > 0 ? Math.round((count / total) * 100) : 0,
        }));
        return {
          questionId: qId,
          questionText: String(q.question_text ?? ''),
          answerFormat: format,
          totalAnswers: total,
          optionCounts,
          recentTextAnswers: [],
        };
      }

      return {
        questionId: qId,
        questionText: String(q.question_text ?? ''),
        answerFormat: format,
        totalAnswers: vals.length,
        optionCounts: [],
        recentTextAnswers: vals.slice(0, 20),
      };
    });

    out.push({
      ...mapSummaryRow(row, userId, config, handleDisplayMode),
      isActive: Boolean(row.is_active),
      hostSpendP: Number(row.host_spend_p ?? 0),
      moderationNote: typeof row.moderation_note === 'string' && row.moderation_note.trim() ? row.moderation_note : null,
      results,
    });
  }

  return out;
}

export async function getCommunitySurveyDetail(
  platformId: string,
  userId: string,
  surveyId: string
): Promise<CommunitySurveyDetailDto> {
  await assertCommunitySurveysEnabled(platformId, userId);
  const config = await getEffectiveSocialConfig(platformId);
  const handleDisplayMode = config.activityFeed.handleDisplayMode ?? 'masked';

  const row = (await db
    .prepare(`
      SELECT
        s.*,
        u.username AS host_username,
        u.status AS host_status,
        COALESCE(u.public_profile_enabled, 1) AS host_public_profile_enabled,
        COALESCE(hr.risk_status, 'clear') AS host_risk_status,
        COALESCE(hfc.review_status, 'none') AS host_review_status,
        (SELECT COUNT(*) FROM internal_survey_questions q WHERE q.survey_id = s.id) AS question_count,
        CASE WHEN EXISTS (
          SELECT 1 FROM internal_survey_completions c WHERE c.survey_id = s.id AND c.user_id = ?
        ) THEN 1 ELSE 0 END AS has_completed,
        CASE WHEN EXISTS (
          SELECT 1 FROM community_survey_flags f WHERE f.survey_id = s.id AND f.reporter_user_id = ?
        ) THEN 1 ELSE 0 END AS has_flagged
      FROM internal_surveys s
      LEFT JOIN platform_users u ON u.id = s.created_by
      LEFT JOIN user_risk_profiles hr ON hr.platform_id = s.platform_id AND hr.user_id = u.id
      LEFT JOIN fraud_cases hfc ON hfc.platform_id = s.platform_id AND hfc.user_id = u.id
      WHERE s.id = ?
        AND s.platform_id = ?
        AND COALESCE(s.is_community, 0) = 1
      LIMIT 1
    `)
    .get(userId, userId, surveyId, platformId)) as Record<string, unknown> | undefined;

  if (!row) {
    throw new CommunitySurveyError(404, 'COMMUNITY_SURVEY_NOT_FOUND', 'Community survey not found.');
  }

  const isMine = Boolean(row.created_by && String(row.created_by) === userId);
  const modStatus = toModerationStatus(row.moderation_status);
  if (!isMine && (!row.is_active || modStatus !== 'active')) {
    throw new CommunitySurveyError(
      404,
      'COMMUNITY_SURVEY_UNAVAILABLE',
      'This Community Survey is no longer available.'
    );
  }

  const questions = (await db
    .prepare(`
      SELECT id, sort_order, question_text, answer_format, options_json
      FROM internal_survey_questions
      WHERE survey_id = ?
      ORDER BY sort_order ASC
    `)
    .all(surveyId)) as Array<Record<string, unknown>>;

  const hostCapEval = !config.communitySurveys.silentCapEnforcement && !isMine
    ? await evaluateCommunitySurveyXpCap({
        platformId,
        userId,
        hostUserId: row.created_by ? String(row.created_by) : null,
        isPaidOrBoosted: Boolean(row.is_boosted),
        configOverride: config,
      })
    : undefined;

  return {
    ...mapSummaryRow(row, userId, config, handleDisplayMode, hostCapEval),
    questions: questions.map((q) => ({
      id: String(q.id),
      sortOrder: Number(q.sort_order ?? 0),
      questionText: String(q.question_text ?? ''),
      answerFormat: q.answer_format === 'text' ? 'text' : 'single_choice',
      options: safeParseJsonArray(q.options_json),
    })),
  };
}

async function assertSafeCommunityText(
  label: string,
  text: string,
  blockExternalUrls: boolean
): Promise<void> {
  if (!text) return;
  if (blockExternalUrls && containsExternalUrl(text)) {
    throw new CommunitySurveyError(
      400,
      'EXTERNAL_URL_BLOCKED',
      `External links are not allowed in Community Surveys (${label}).`
    );
  }
  const mod = await checkTextAgainstBlocklist(text);
  if (mod.blocked) {
    throw new CommunitySurveyError(
      400,
      'CONTENT_BLOCKED',
      `Please remove restricted words from ${label} before publishing.`
    );
  }
}

export async function createCommunitySurvey(params: {
  platformId: string;
  userId: string;
  title: unknown;
  description: unknown;
  isBoosted?: unknown;
  quota?: unknown;
  questions: unknown;
}): Promise<{ survey: CommunitySurveyMineDto; hostQuota: CommunitySurveyHostQuotaDto }> {
  const { platformId, userId } = params;
  await assertCommunitySurveysEnabled(platformId, userId);
  const config = await getEffectiveSocialConfig(platformId);
  const comm = config.communitySurveys;

  const eligibility = await evaluateSocialRewardEligibility(platformId, userId, config);
  if (!eligibility.eligible) {
    throw new CommunitySurveyError(
      403,
      'COMMUNITY_HOST_INELIGIBLE',
      'Your account is currently restricted from hosting Community Surveys.'
    );
  }

  const userInfo = await getUserLevelAndStatus(platformId, userId);
  if (!userInfo) {
    throw new CommunitySurveyError(404, 'USER_NOT_FOUND', 'Account not found.');
  }
  if (userInfo.level < comm.minHostLevel) {
    throw new CommunitySurveyError(
      403,
      'HOST_LEVEL_TOO_LOW',
      `Reach Level ${comm.minHostLevel} to host Community Surveys.`
    );
  }

  const isBoosted = Boolean(params.isBoosted);
  const quotaSnapshot = await getHostQuotaForUser(platformId, userId, config);
  if (!isBoosted && quotaSnapshot.freeQuotaRemaining <= 0) {
    throw new CommunitySurveyError(
      429,
      'FREE_HOST_QUOTA_REACHED',
      `You have used all ${comm.freeHostQuotaPerWeek} free Community Survey slots this week. Boost this survey to publish immediately.`
    );
  }

  const title = sanitizeText(params.title, 100);
  if (title.length < 4) {
    throw new CommunitySurveyError(400, 'INVALID_TITLE', 'Survey title must be at least 4 characters.');
  }
  const description = sanitizeText(params.description, 400);

  const maxRepliesCap = isBoosted ? comm.maxResponsesBoosted : comm.maxResponsesFree;
  let parsedQuota: number | null = maxRepliesCap > 0 ? maxRepliesCap : null;
  if (params.quota !== undefined && params.quota !== null && params.quota !== '') {
    const qNum = Number(params.quota);
    if (!Number.isFinite(qNum) || qNum < 1 || qNum > 5000) {
      throw new CommunitySurveyError(400, 'INVALID_QUOTA', 'Response limit must be between 1 and 5000.');
    }
    const floored = Math.floor(qNum);
    if (maxRepliesCap > 0 && floored > maxRepliesCap) {
      throw new CommunitySurveyError(
        400,
        'INVALID_QUOTA',
        `${isBoosted ? 'Boosted' : 'Free'} Community Surveys support up to ${maxRepliesCap} responses.`
      );
    }
    parsedQuota = floored;
  }

  if (!Array.isArray(params.questions) || params.questions.length === 0) {
    throw new CommunitySurveyError(400, 'QUESTIONS_REQUIRED', 'Add at least 1 question.');
  }
  const maxQ = isBoosted ? comm.maxQuestionsBoosted : comm.maxQuestionsFree;
  if (params.questions.length > maxQ) {
    throw new CommunitySurveyError(
      400,
      'TOO_MANY_QUESTIONS',
      `${isBoosted ? 'Boosted' : 'Free'} Community Surveys support up to ${maxQ} questions.`
    );
  }

  const validatedQuestions: Array<{
    questionText: string;
    answerFormat: InternalSurveyAnswerFormat;
    options: string[];
  }> = [];

  for (let i = 0; i < params.questions.length; i += 1) {
    const rawQ = params.questions[i] as Partial<CommunitySurveyQuestionInput> | null;
    const questionText = sanitizeText(rawQ?.questionText, 240);
    if (questionText.length < 4) {
      throw new CommunitySurveyError(
        400,
        'INVALID_QUESTION',
        `Question ${i + 1} must be at least 4 characters.`
      );
    }
    const answerFormat: InternalSurveyAnswerFormat = rawQ?.answerFormat === 'text' ? 'text' : 'single_choice';
    let options: string[] = [];
    if (answerFormat === 'single_choice') {
      const rawOpts = Array.isArray(rawQ?.options) ? rawQ.options : [];
      const seen = new Set<string>();
      for (const opt of rawOpts) {
        const cleanOpt = sanitizeText(opt, 80);
        if (!cleanOpt) continue;
        const lower = cleanOpt.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        options.push(cleanOpt);
      }
      if (options.length < 2 || options.length > 6) {
        throw new CommunitySurveyError(
          400,
          'INVALID_OPTIONS',
          `Question ${i + 1} needs between 2 and 6 unique choices.`
        );
      }
    }
    validatedQuestions.push({ questionText, answerFormat, options });
  }

  await assertSafeCommunityText('title', title, comm.blockExternalUrls);
  await assertSafeCommunityText('description', description, comm.blockExternalUrls);
  for (let i = 0; i < validatedQuestions.length; i += 1) {
    await assertSafeCommunityText(`question ${i + 1}`, validatedQuestions[i].questionText, comm.blockExternalUrls);
    for (const opt of validatedQuestions[i].options) {
      await assertSafeCommunityText(`question ${i + 1} option`, opt, comm.blockExternalUrls);
    }
  }

  const spendP = isBoosted ? Math.max(0, Math.floor(comm.paidHostMinSpendP)) : 0;
  if (isBoosted && spendP > 0 && userInfo.balance < spendP) {
    throw new CommunitySurveyError(
      400,
      'INSUFFICIENT_BALANCE',
      `Boosting a Community Survey requires ${spendP.toLocaleString()} P (you have ${userInfo.balance.toLocaleString()} P).`
    );
  }

  const surveyId = `cs_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  let debitCommitted = false;

  if (isBoosted && spendP > 0) {
    const debit = await executeAtomicLedgerMutation({
      platformId,
      userId,
      txType: 'community_survey_boost',
      amount: -spendP,
      referenceType: 'community_survey',
      referenceId: surveyId,
      idempotencyKey: `comm_boost_${surveyId}`,
      metadata: {
        title,
        boostRevenuePool: comm.boostRevenuePool,
      },
      skipLevelAutoGrant: true,
    });
    debitCommitted = !debit.duplicate;
  }

  try {
    await db.transaction(async () => {
      if (!isBoosted) {
        const weekBounds = getCurrentWindowBounds('weekly', config.cadences, new Date());
        const hostedRow = (await db
          .prepare(`
            SELECT COALESCE(COUNT(*), 0) AS cnt
            FROM internal_surveys
            WHERE platform_id = ?
              AND COALESCE(is_community, 0) = 1
              AND COALESCE(is_boosted, 0) = 0
              AND created_by = ?
              AND created_at >= ?
              AND created_at < ?
          `)
          .get(platformId, userId, weekBounds.startIso, weekBounds.endIso)) as { cnt: number } | undefined;
        if (Number(hostedRow?.cnt ?? 0) >= comm.freeHostQuotaPerWeek) {
          throw new CommunitySurveyError(
            429,
            'FREE_HOST_QUOTA_REACHED',
            `You have used all ${comm.freeHostQuotaPerWeek} free Community Survey slots this week. Boost this survey to publish immediately.`
          );
        }
      }

      await db
        .prepare(`
          INSERT INTO internal_surveys (
            id, platform_id, scope, target_user_id, title, description,
            reward_p, reward_xp, screenout_reward_p, screenout_reward_xp, screenout_min_pct,
            estimated_minutes, quota, completions_count, quality_threshold,
            is_onboarding, onboarding_profile_mapping_json, expires_at,
            is_active, is_community, is_boosted, host_spend_p,
            moderation_status, flag_count, created_by, created_at
          ) VALUES (?, ?, 'platform', NULL, ?, ?, 0, ?, 0, 0, 0, ?, ?, 0, 0, 0, '{}', NULL, 1, 1, ?, ?, 'active', 0, ?, ?)
        `)
        .run(
          surveyId,
          platformId,
          title,
          description,
          isBoosted ? comm.paidBoostedXp : comm.freeXp,
          estimateMinutesFromQuestions(validatedQuestions.length),
          parsedQuota,
          isBoosted ? 1 : 0,
          spendP,
          userId,
          nowIso
        );

      for (let i = 0; i < validatedQuestions.length; i += 1) {
        const q = validatedQuestions[i];
        await db
          .prepare(`
            INSERT INTO internal_survey_questions (
              id, survey_id, sort_order, question_text, question_type, answer_format, options_json, expected_answer, quality_weight
            ) VALUES (?, ?, ?, ?, 'regular', ?, ?, NULL, 0)
          `)
          .run(
            `csq_${crypto.randomUUID().slice(0, 12)}`,
            surveyId,
            i,
            q.questionText,
            q.answerFormat,
            JSON.stringify(q.options)
          );
      }
    });
  } catch (err) {
    if (debitCommitted && spendP > 0) {
      await executeAtomicLedgerMutation({
        platformId,
        userId,
        txType: 'community_survey_boost',
        amount: spendP,
        referenceType: 'community_survey',
        referenceId: surveyId,
        idempotencyKey: `comm_boost_refund_${surveyId}`,
        metadata: {
          title,
          reason: 'create_rollback',
          boostRevenuePool: comm.boostRevenuePool,
        },
        skipLevelAutoGrant: true,
      }).catch((refundErr) => {
        console.error('[communitySurveys] boost rollback failed:', refundErr);
      });
    }
    throw err;
  }

  if (debitCommitted && spendP > 0) {
    await recordPlatformFinanceEvent({
      platformId,
      entryType: 'community_survey_boost',
      category: 'other',
      masterDeltaP: 0,
      userDeltaP: -spendP,
      poolDeltas: {
        users: -spendP,
        [comm.boostRevenuePool]: spendP,
      },
      userId,
      referenceType: 'community_survey',
      referenceId: surveyId,
      note: `Community Survey boost fee (${title}) — Users -P${spendP} → ${comm.boostRevenuePool} +P${spendP}`,
      idempotencyKey: `fin_comm_boost_${surveyId}`,
      metadata: {
        surveyId,
        boostRevenuePool: comm.boostRevenuePool,
      },
    });
  }

  await writeAuditLog({
    actorType: 'user',
    actorId: userId,
    platformId,
    action: 'community_survey.created',
    targetType: 'internal_survey',
    targetId: surveyId,
    diff: {
      title,
      isBoosted,
      spendP,
      boostRevenuePool: isBoosted ? comm.boostRevenuePool : null,
      questionCount: validatedQuestions.length,
    },
  });

  const mineList = await listMyHostedCommunitySurveys(platformId, userId);
  const created = mineList.find((s) => s.id === surveyId);
  const hostQuota = await getHostQuotaForUser(platformId, userId, config);
  if (!created) {
    throw new CommunitySurveyError(500, 'CREATE_LOAD_FAILED', 'Survey created but could not be loaded.');
  }
  return { survey: created, hostQuota };
}

export async function submitCommunitySurvey(params: {
  platformId: string;
  userId: string;
  surveyId: string;
  answers: Record<string, unknown>;
}): Promise<{
  submitted: boolean;
  xpAwarded: number;
  silent: boolean;
  capped: boolean;
  message: string;
}> {
  const { platformId, userId, surveyId, answers } = params;
  await assertCommunitySurveysEnabled(platformId, userId);
  const config = await getEffectiveSocialConfig(platformId);

  const eligibility = await evaluateSocialRewardEligibility(platformId, userId, config);
  if (!eligibility.eligible) {
    throw new CommunitySurveyError(
      403,
      'COMMUNITY_PARTICIPANT_INELIGIBLE',
      'Your account is currently ineligible to earn from Community Surveys.'
    );
  }

  const row = (await db
    .prepare(`
      SELECT *
      FROM internal_surveys
      WHERE id = ?
        AND platform_id = ?
        AND COALESCE(is_community, 0) = 1
      LIMIT 1
    `)
    .get(surveyId, platformId)) as Record<string, unknown> | undefined;

  if (!row || !row.is_active || toModerationStatus(row.moderation_status) !== 'active') {
    throw new CommunitySurveyError(
      404,
      'COMMUNITY_SURVEY_UNAVAILABLE',
      'This Community Survey was closed or removed before submission.'
    );
  }

  const hostUserId = row.created_by ? String(row.created_by) : null;
  if (hostUserId && hostUserId === userId) {
    throw new CommunitySurveyError(403, 'SELF_SURVEY_BLOCKED', 'You cannot answer your own Community Survey.');
  }

  if (row.quota != null && Number(row.completions_count ?? 0) >= Number(row.quota)) {
    throw new CommunitySurveyError(409, 'COMMUNITY_SURVEY_FULL', 'This Community Survey has reached its response limit.');
  }

  const existing = (await db
    .prepare(`SELECT id FROM internal_survey_completions WHERE survey_id = ? AND user_id = ? LIMIT 1`)
    .get(surveyId, userId)) as { id: string } | undefined;
  if (existing) {
    throw new CommunitySurveyError(409, 'ALREADY_COMPLETED', 'You have already answered this Community Survey.');
  }

  const questions = (await db
    .prepare(`
      SELECT id, question_text, answer_format, options_json
      FROM internal_survey_questions
      WHERE survey_id = ?
      ORDER BY sort_order ASC
    `)
    .all(surveyId)) as Array<Record<string, unknown>>;

  const sanitizedAnswers: Record<string, string> = {};
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const qId = String(q.id);
    const rawVal = answers[qId];
    const textVal = sanitizeText(rawVal, 400);
    if (!textVal) {
      throw new CommunitySurveyError(400, 'ANSWER_REQUIRED', `Please answer question ${i + 1}.`);
    }
    if (q.answer_format !== 'text') {
      const opts = safeParseJsonArray(q.options_json);
      if (opts.length > 0 && !opts.includes(textVal)) {
        throw new CommunitySurveyError(400, 'INVALID_ANSWER_OPTION', `Invalid choice for question ${i + 1}.`);
      }
    }
    sanitizedAnswers[qId] = textVal;
  }

  const capEval = await evaluateCommunitySurveyXpCap({
    platformId,
    userId,
    hostUserId,
    isPaidOrBoosted: Boolean(row.is_boosted),
    configOverride: config,
  });

  if (!capEval.allowSubmit) {
    const reasonMsg = buildCapNotice(capEval.reasonCodes) ?? 'Community Survey XP cap reached. Please try again later.';
    throw new CommunitySurveyError(429, 'COMMUNITY_XP_CAP_REACHED', reasonMsg);
  }

  const awardXp = Math.max(0, Math.floor(capEval.awardXp));
  const nowIso = new Date().toISOString();
  const completionId = `csc_${crypto.randomUUID().slice(0, 12)}`;

  try {
    await db.transaction(async () => {
      await db
        .prepare(`
          INSERT INTO internal_survey_completions (
            id, survey_id, platform_id, user_id, answers_json,
            outcome, passed_checks, quality_score, reward_credited, xp_credited, created_at
          ) VALUES (?, ?, ?, ?, ?, 'completed', 1, 100, 0, ?, ?)
        `)
        .run(completionId, surveyId, platformId, userId, JSON.stringify(sanitizedAnswers), awardXp, nowIso);

      const quotaUpdate = await db
        .prepare(`
          UPDATE internal_surveys
          SET completions_count = COALESCE(completions_count, 0) + 1
          WHERE id = ?
            AND platform_id = ?
            AND COALESCE(is_community, 0) = 1
            AND is_active = 1
            AND moderation_status = 'active'
            AND (quota IS NULL OR COALESCE(completions_count, 0) < quota)
        `)
        .run(surveyId, platformId);

      if (quotaUpdate.changes === 0) {
        throw new CommunitySurveyError(
          409,
          'COMMUNITY_SURVEY_FULL',
          'This Community Survey has closed or reached its response limit.'
        );
      }
    });
  } catch (err: unknown) {
    if (err instanceof CommunitySurveyError) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('unique') || msg.toLowerCase().includes('duplicate')) {
      throw new CommunitySurveyError(409, 'ALREADY_COMPLETED', 'You have already answered this Community Survey.');
    }
    throw err;
  }

  if (awardXp > 0) {
    await executeAtomicLedgerMutation({
      platformId,
      userId,
      txType: 'survey_credit',
      amount: 0,
      xpDelta: awardXp,
      referenceType: 'community_survey',
      referenceId: surveyId,
      idempotencyKey: `comm_survey_${surveyId}_${userId}`,
      metadata: {
        isCommunity: true,
        isBoosted: Boolean(row.is_boosted),
        hostUserId,
        excludeFromLeaderboards: config.communitySurveys.excludeFromLeaderboards,
        excludeFromGroupDrops: config.communitySurveys.excludeFromGroupDrops,
      },
    });
  }

  let message = awardXp > 0
    ? `Thanks for sharing your answer! You earned +${awardXp} XP.`
    : 'Thanks for sharing your answer!';
  if (capEval.capped && awardXp === 0 && !capEval.silent) {
    message = `Response recorded! ${buildCapNotice(capEval.reasonCodes) ?? 'No XP was awarded due to your current cap.'}`;
  } else if (capEval.capped && awardXp > 0 && !capEval.silent) {
    message = `Thanks for answering! You earned +${awardXp} XP (adjusted to stay within your cap).`;
  }

  return {
    submitted: true,
    xpAwarded: awardXp,
    silent: capEval.silent,
    capped: capEval.capped,
    message,
  };
}

export async function flagCommunitySurvey(params: {
  platformId: string;
  userId: string;
  surveyId: string;
  reason: unknown;
  details?: unknown;
}): Promise<{ flagged: boolean; autoHidden: boolean; flagCount: number }> {
  const { platformId, userId, surveyId } = params;
  await assertCommunitySurveysEnabled(platformId, userId);

  const config = await getEffectiveSocialConfig(platformId);
  const eligibility = await evaluateSocialRewardEligibility(platformId, userId, config);
  if (!eligibility.eligible) {
    throw new CommunitySurveyError(
      403,
      'COMMUNITY_FLAG_INELIGIBLE',
      'Your account is currently restricted from reporting Community Surveys.'
    );
  }

  const reasonRaw = typeof params.reason === 'string' ? params.reason.trim().toLowerCase() : '';
  if (!VALID_FLAG_REASONS.has(reasonRaw as CommunitySurveyFlagReason)) {
    throw new CommunitySurveyError(400, 'INVALID_FLAG_REASON', 'Please select a valid report reason.');
  }
  const reason = reasonRaw as CommunitySurveyFlagReason;
  const details = sanitizeText(params.details, 300);

  const row = (await db
    .prepare(`SELECT id, created_by, is_active, moderation_status, title FROM internal_surveys WHERE id = ? AND platform_id = ? AND COALESCE(is_community, 0) = 1 LIMIT 1`)
    .get(surveyId, platformId)) as
    | { id: string; created_by: string | null; is_active: number; moderation_status: string; title: string }
    | undefined;

  if (!row) {
    throw new CommunitySurveyError(404, 'COMMUNITY_SURVEY_NOT_FOUND', 'Community survey not found.');
  }
  const currentMod = toModerationStatus(row.moderation_status);
  if (!row.is_active || currentMod === 'hidden' || currentMod === 'removed') {
    throw new CommunitySurveyError(
      404,
      'COMMUNITY_SURVEY_UNAVAILABLE',
      'This Community Survey has already been hidden or removed.'
    );
  }
  if (row.created_by && row.created_by === userId) {
    throw new CommunitySurveyError(400, 'CANNOT_FLAG_OWN', 'You cannot report your own survey.');
  }

  const nowIso = new Date().toISOString();
  try {
    await db
      .prepare(`
        INSERT INTO community_survey_flags (id, platform_id, survey_id, reporter_user_id, reason, details, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?)
      `)
      .run(`csf_${crypto.randomUUID().slice(0, 12)}`, platformId, surveyId, userId, reason, details, nowIso);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('unique') || msg.toLowerCase().includes('duplicate')) {
      throw new CommunitySurveyError(409, 'ALREADY_FLAGGED', 'You have already reported this survey.');
    }
    throw err;
  }

  const countRow = (await db
    .prepare(`SELECT COALESCE(COUNT(*), 0) AS cnt FROM community_survey_flags WHERE survey_id = ? AND status = 'open'`)
    .get(surveyId)) as { cnt: number } | undefined;
  const openFlagCount = Number(countRow?.cnt ?? 0);

  const threshold = Math.max(1, config.communitySurveys.autoHideFlagThreshold);
  const shouldAutoHide = openFlagCount >= threshold && toModerationStatus(row.moderation_status) === 'active';

  if (shouldAutoHide) {
    await db
      .prepare(`
        UPDATE internal_surveys
        SET flag_count = ?, moderation_status = 'flagged', host_notified_at = NULL
        WHERE id = ?
      `)
      .run(openFlagCount, surveyId);

    await writeAuditLog({
      actorType: 'system',
      actorId: 'community_moderation',
      platformId,
      action: 'community_survey.auto_hidden_flagged',
      targetType: 'internal_survey',
      targetId: surveyId,
      diff: {
        title: row.title,
        openFlagCount,
        threshold,
        hostUserId: row.created_by,
        pendingNotificationHook: true,
      },
    });
  } else {
    await db
      .prepare(`UPDATE internal_surveys SET flag_count = ? WHERE id = ?`)
      .run(openFlagCount, surveyId);
  }

  return { flagged: true, autoHidden: shouldAutoHide, flagCount: openFlagCount };
}

export async function archiveOwnCommunitySurvey(
  platformId: string,
  userId: string,
  surveyId: string
): Promise<{ archived: boolean }> {
  await assertCommunitySurveysEnabled(platformId, userId);
  const row = (await db
    .prepare(`SELECT id, created_by FROM internal_surveys WHERE id = ? AND platform_id = ? AND COALESCE(is_community, 0) = 1 LIMIT 1`)
    .get(surveyId, platformId)) as { id: string; created_by: string | null } | undefined;

  if (!row || row.created_by !== userId) {
    throw new CommunitySurveyError(404, 'COMMUNITY_SURVEY_NOT_FOUND', 'Survey not found.');
  }

  await db.prepare(`UPDATE internal_surveys SET is_active = 0 WHERE id = ?`).run(surveyId);
  return { archived: true };
}

export async function listAdminCommunitySurveys(
  platformId: string,
  statusFilter?: string
): Promise<AdminCommunitySurveyDto[]> {
  const validFilter =
    statusFilter === 'active' ||
    statusFilter === 'flagged' ||
    statusFilter === 'hidden' ||
    statusFilter === 'removed'
      ? statusFilter
      : null;

  const rows = (validFilter
    ? await db
        .prepare(`
          SELECT
            s.*,
            u.username AS host_username,
            COALESCE(u.level, 1) AS host_level,
            COALESCE(u.status, 'unknown') AS host_status,
            COALESCE(r.risk_status, 'clear') AS host_risk_status,
            COALESCE(fc.review_status, 'none') AS host_review_status,
            (SELECT COUNT(*) FROM internal_survey_questions q WHERE q.survey_id = s.id) AS question_count
          FROM internal_surveys s
          LEFT JOIN platform_users u ON u.id = s.created_by
          LEFT JOIN user_risk_profiles r ON r.platform_id = s.platform_id AND r.user_id = s.created_by
          LEFT JOIN fraud_cases fc ON fc.platform_id = s.platform_id AND fc.user_id = s.created_by
          WHERE s.platform_id = ?
            AND COALESCE(s.is_community, 0) = 1
            AND s.moderation_status = ?
          ORDER BY
            CASE s.moderation_status WHEN 'flagged' THEN 0 WHEN 'active' THEN 1 WHEN 'hidden' THEN 2 ELSE 3 END,
            s.flag_count DESC,
            s.created_at DESC
          LIMIT 100
        `)
        .all(platformId, validFilter)
    : await db
        .prepare(`
          SELECT
            s.*,
            u.username AS host_username,
            COALESCE(u.level, 1) AS host_level,
            COALESCE(u.status, 'unknown') AS host_status,
            COALESCE(r.risk_status, 'clear') AS host_risk_status,
            COALESCE(fc.review_status, 'none') AS host_review_status,
            (SELECT COUNT(*) FROM internal_survey_questions q WHERE q.survey_id = s.id) AS question_count
          FROM internal_surveys s
          LEFT JOIN platform_users u ON u.id = s.created_by
          LEFT JOIN user_risk_profiles r ON r.platform_id = s.platform_id AND r.user_id = s.created_by
          LEFT JOIN fraud_cases fc ON fc.platform_id = s.platform_id AND fc.user_id = s.created_by
          WHERE s.platform_id = ?
            AND COALESCE(s.is_community, 0) = 1
          ORDER BY
            CASE s.moderation_status WHEN 'flagged' THEN 0 WHEN 'active' THEN 1 WHEN 'hidden' THEN 2 ELSE 3 END,
            s.flag_count DESC,
            s.created_at DESC
          LIMIT 100
        `)
        .all(platformId)) as Array<Record<string, unknown>>;

  const out: AdminCommunitySurveyDto[] = [];
  for (const row of rows) {
    const surveyId = String(row.id);
    const flagRows = (await db
      .prepare(`
        SELECT f.id, f.reason, f.details, f.status, f.created_at, u.username AS reporter_username
        FROM community_survey_flags f
        LEFT JOIN platform_users u ON u.id = f.reporter_user_id
        WHERE f.survey_id = ?
        ORDER BY f.created_at DESC
        LIMIT 30
      `)
      .all(surveyId)) as Array<Record<string, unknown>>;

    out.push({
      id: surveyId,
      platformId: String(row.platform_id ?? platformId),
      title: String(row.title ?? ''),
      description: String(row.description ?? ''),
      isBoosted: Boolean(row.is_boosted),
      hostSpendP: Number(row.host_spend_p ?? 0),
      isActive: Boolean(row.is_active),
      moderationStatus: toModerationStatus(row.moderation_status),
      moderationNote: typeof row.moderation_note === 'string' ? row.moderation_note : null,
      moderatedBy: typeof row.moderated_by === 'string' ? row.moderated_by : null,
      moderatedAt: typeof row.moderated_at === 'string' ? row.moderated_at : null,
      hostNotifiedAt: typeof row.host_notified_at === 'string' ? row.host_notified_at : null,
      flagCount: Number(row.flag_count ?? 0),
      completionsCount: Number(row.completions_count ?? 0),
      questionCount: Number(row.question_count ?? 0),
      createdAt: String(row.created_at),
      host: {
        id: row.created_by ? String(row.created_by) : '',
        username: typeof row.host_username === 'string' ? row.host_username : null,
        level: Number(row.host_level ?? 1),
        status: String(row.host_status ?? 'unknown'),
        riskStatus: String(row.host_risk_status ?? 'clear'),
        reviewStatus: String(row.host_review_status ?? 'none'),
      },
      flags: flagRows.map((f) => ({
        id: String(f.id),
        reporterUsername: typeof f.reporter_username === 'string' ? f.reporter_username : null,
        reason: (typeof f.reason === 'string' ? f.reason : 'other') as CommunitySurveyFlagReason,
        details: String(f.details ?? ''),
        status: (f.status === 'dismissed' || f.status === 'actioned' ? f.status : 'open') as 'open' | 'dismissed' | 'actioned',
        createdAt: String(f.created_at),
      })),
    });
  }

  return out;
}

export async function moderateCommunitySurvey(params: {
  platformId: string;
  staffId: string;
  surveyId: string;
  action: unknown;
  note?: unknown;
}): Promise<AdminCommunitySurveyDto> {
  const { platformId, staffId, surveyId } = params;
  const action = typeof params.action === 'string' ? params.action.trim().toLowerCase() : '';
  if (!['approve', 'restore', 'hide', 'remove'].includes(action)) {
    throw new CommunitySurveyError(400, 'INVALID_MODERATION_ACTION', 'Action must be approve, restore, hide, or remove.');
  }
  const note = sanitizeText(params.note, 300);

  const row = (await db
    .prepare(`SELECT id, title, created_by FROM internal_surveys WHERE id = ? AND platform_id = ? AND COALESCE(is_community, 0) = 1 LIMIT 1`)
    .get(surveyId, platformId)) as { id: string; title: string; created_by: string | null } | undefined;

  if (!row) {
    throw new CommunitySurveyError(404, 'COMMUNITY_SURVEY_NOT_FOUND', 'Community survey not found.');
  }

  const nowIso = new Date().toISOString();
  let nextModStatus: CommunitySurveyModerationStatus = 'active';
  let nextIsActive = 1;
  let flagNextStatus: 'dismissed' | 'actioned' = 'dismissed';

  if (action === 'approve' || action === 'restore') {
    nextModStatus = 'active';
    nextIsActive = 1;
    flagNextStatus = 'dismissed';
  } else if (action === 'hide') {
    nextModStatus = 'hidden';
    nextIsActive = 1;
    flagNextStatus = 'actioned';
  } else {
    nextModStatus = 'removed';
    nextIsActive = 0;
    flagNextStatus = 'actioned';
  }

  await db
    .prepare(`
      UPDATE internal_surveys
      SET moderation_status = ?,
          is_active = ?,
          moderation_note = ?,
          moderated_by = ?,
          moderated_at = ?
      WHERE id = ?
    `)
    .run(nextModStatus, nextIsActive, note || null, staffId, nowIso, surveyId);

  await db
    .prepare(`UPDATE community_survey_flags SET status = ? WHERE survey_id = ? AND status = 'open'`)
    .run(flagNextStatus, surveyId);

  await writeAuditLog({
    actorType: 'staff',
    actorId: staffId,
    platformId,
    action: 'community_survey.moderated',
    targetType: 'internal_survey',
    targetId: surveyId,
    diff: {
      title: row.title,
      hostUserId: row.created_by,
      action,
      moderationStatus: nextModStatus,
      note,
      pendingNotificationHook: true,
    },
  });

  const refreshed = await listAdminCommunitySurveys(platformId);
  const found = refreshed.find((s) => s.id === surveyId);
  if (!found) {
    throw new CommunitySurveyError(404, 'COMMUNITY_SURVEY_NOT_FOUND', 'Survey missing after moderation.');
  }
  return found;
}
