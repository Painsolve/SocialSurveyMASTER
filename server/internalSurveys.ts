import crypto from 'node:crypto';
import type { Request } from 'express';
import { db } from './db.ts';
import { resolveConfigForUser } from './configResolver.ts';
import { checkReferralOverlap, recordSecurityEventAndEvaluateRisk } from './fraud.ts';
import { executeAtomicLedgerMutation } from './ledger.ts';
import { recordPlatformFinanceEvent } from './finance.ts';
import { checkAndEmitCleanSurveyMilestone } from './activityFeed.ts';
import { recordGroupDropSurveyContribution } from './groupDrops.ts';
import { syncUserBadges } from './publicProfiles.ts';
import { clampReferralPctWithCeiling } from './socialGuardrails.ts';
import { computeProfileCompleteness, parseDemographics, validateAndMergeDemographics } from './profiling.ts';
import type {
  AdminInternalSurvey,
  AdminInternalSurveyQuestion,
  AdminInternalSurveyResponseEntry,
  AdminInternalSurveyResponses,
  InternalSurveyAnswerFormat,
  InternalSurveyDetail,
  InternalSurveyOutcome,
  InternalSurveyQuestionInput,
  InternalSurveyQuestionType,
  InternalSurveyScope,
  InternalSurveyStepCheckResult,
  InternalSurveySummary,
  InternalSurveyUserQuestion,
  StructuredDemographics,
} from './types.ts';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

export class InternalSurveyError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'InternalSurveyError';
    this.status = status;
    this.code = code;
  }
}

export interface NormalizedInternalSurveyInput {
  scope: InternalSurveyScope;
  platformId: string | null;
  targetUserId: string | null;
  targetUsername: string | null;
  targetEmail: string | null;
  title: string;
  description: string;
  rewardP: number;
  rewardXp: number;
  screenoutRewardP: number;
  screenoutRewardXp: number;
  screenoutMinPct: number;
  estimatedMinutes: number;
  quota: number | null;
  qualityThreshold: number;
  expiresAt: string | null;
  isActive: boolean;
  isOnboarding?: boolean;
  onboardingProfileMapping?: Record<string, string>;
  questions: Array<{
    id: string;
    sortOrder: number;
    questionText: string;
    questionType: InternalSurveyQuestionType;
    answerFormat: InternalSurveyAnswerFormat;
    options: string[];
    expectedAnswers: string[];
    qualityWeight: number;
  }>;
}

function safeJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((item) => String(item).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseExpectedAnswers(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      // fall through to single string
    }
  }
  return [trimmed];
}

function serializeExpectedAnswers(expectedAnswers: string[]): string | null {
  if (!expectedAnswers.length) return null;
  return JSON.stringify(expectedAnswers);
}

function isSurveyExpired(expiresAt: unknown): boolean {
  if (typeof expiresAt !== 'string' || !expiresAt.trim()) return false;
  const ts = Date.parse(expiresAt);
  return Number.isFinite(ts) && ts <= Date.now();
}

function isQuotaReached(quota: unknown, completionsCount: unknown): boolean {
  if (quota === null || quota === undefined) return false;
  const q = Number(quota);
  if (!Number.isFinite(q)) return false;
  return Number(completionsCount ?? 0) >= q;
}

export async function validateAndNormalizeInternalSurveyInput(
  body: Record<string, unknown>,
  contextPlatformId: string
): Promise<NormalizedInternalSurveyInput> {
  const scopeRaw = typeof body.scope === 'string' ? body.scope.trim() : 'platform';
  if (scopeRaw !== 'global' && scopeRaw !== 'platform' && scopeRaw !== 'user') {
    throw new InternalSurveyError(400, 'INVALID_SCOPE', 'Scope must be global, platform, or user.');
  }
  const scope: InternalSurveyScope = scopeRaw;

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 3 || title.length > 180) {
    throw new InternalSurveyError(400, 'INVALID_TITLE', 'Survey title must be between 3 and 180 characters.');
  }

  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 800) : '';

  const rewardP = Math.trunc(Number(body.rewardP ?? 0));
  const rewardXp = Math.trunc(Number(body.rewardXp ?? 0));
  if (!Number.isFinite(rewardP) || rewardP < 0 || rewardP > 1_000_000) {
    throw new InternalSurveyError(400, 'INVALID_REWARD', 'P reward must be a whole number 0 or higher.');
  }
  if (!Number.isFinite(rewardXp) || rewardXp < 0 || rewardXp > 1_000_000) {
    throw new InternalSurveyError(400, 'INVALID_XP', 'XP reward must be a whole number 0 or higher.');
  }
  if (rewardP <= 0 && rewardXp <= 0) {
    throw new InternalSurveyError(400, 'INVALID_REWARD', 'Assign at least a P reward or XP reward above 0.');
  }

  const screenoutRewardP =
    body.screenoutRewardP === undefined || body.screenoutRewardP === null || String(body.screenoutRewardP).trim() === ''
      ? 0
      : Math.trunc(Number(body.screenoutRewardP));
  if (!Number.isFinite(screenoutRewardP) || screenoutRewardP < 0 || screenoutRewardP > 1_000_000) {
    throw new InternalSurveyError(400, 'INVALID_SCREENOUT_REWARD', 'Screen-out P reward must be a whole number 0 or higher.');
  }

  const screenoutRewardXp =
    body.screenoutRewardXp === undefined || body.screenoutRewardXp === null || String(body.screenoutRewardXp).trim() === ''
      ? 0
      : Math.trunc(Number(body.screenoutRewardXp));
  if (!Number.isFinite(screenoutRewardXp) || screenoutRewardXp < 0 || screenoutRewardXp > 1_000_000) {
    throw new InternalSurveyError(400, 'INVALID_SCREENOUT_XP', 'Screen-out XP reward must be a whole number 0 or higher.');
  }

  const screenoutMinPct =
    body.screenoutMinPct === undefined || body.screenoutMinPct === null || String(body.screenoutMinPct).trim() === ''
      ? 0
      : Math.trunc(Number(body.screenoutMinPct));
  if (!Number.isFinite(screenoutMinPct) || screenoutMinPct < 0 || screenoutMinPct > 100) {
    throw new InternalSurveyError(
      400,
      'INVALID_SCREENOUT_PCT',
      'Screen-out minimum completion % must be a whole number between 0 and 100.'
    );
  }

  const estimatedMinutes = Math.max(1, Math.min(120, Math.trunc(Number(body.estimatedMinutes ?? 3) || 3)));

  let quota: number | null = null;
  if (body.quota !== null && body.quota !== undefined && String(body.quota).trim() !== '') {
    const parsedQuota = Math.trunc(Number(body.quota));
    if (!Number.isFinite(parsedQuota) || parsedQuota < 1 || parsedQuota > 10_000_000) {
      throw new InternalSurveyError(400, 'INVALID_QUOTA', 'Quota must be blank (unlimited) or a positive whole number.');
    }
    quota = parsedQuota;
  }

  const rawQualityThreshold =
    body.qualityThreshold === undefined || body.qualityThreshold === null || String(body.qualityThreshold).trim() === ''
      ? 10
      : Math.trunc(Number(body.qualityThreshold));
  if (!Number.isFinite(rawQualityThreshold) || rawQualityThreshold < 1 || rawQualityThreshold > 1000) {
    throw new InternalSurveyError(
      400,
      'INVALID_QUALITY_THRESHOLD',
      'Quality fail threshold must be a whole number between 1 and 1000.'
    );
  }
  const qualityThreshold = rawQualityThreshold;

  let expiresAt: string | null = null;
  if (typeof body.expiresAt === 'string' && body.expiresAt.trim()) {
    const parsedDate = new Date(body.expiresAt.trim());
    if (Number.isNaN(parsedDate.getTime())) {
      throw new InternalSurveyError(400, 'INVALID_EXPIRY', 'Expiry date/time is invalid.');
    }
    expiresAt = parsedDate.toISOString();
  }

  let platformId: string | null = scope === 'global' ? null : contextPlatformId;
  let targetUserId: string | null = null;
  let targetUsername: string | null = null;
  let targetEmail: string | null = null;

  if (scope === 'user') {
    const rawTarget =
      typeof body.targetUserId === 'string' && body.targetUserId.trim()
        ? body.targetUserId.trim()
        : typeof body.targetUserIdentifier === 'string' && body.targetUserIdentifier.trim()
          ? body.targetUserIdentifier.trim()
          : '';
    if (!rawTarget) {
      throw new InternalSurveyError(400, 'INVALID_TARGET_USER', 'Target user is required when scope is user.');
    }

    const userRow = (await db
      .prepare(
        `SELECT id, username, email
         FROM platform_users
         WHERE platform_id = ?
           AND (id = ? OR LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?))
         LIMIT 1`
      )
      .get(contextPlatformId, rawTarget, rawTarget, rawTarget)) as
      | { id: string; username: string; email: string }
      | undefined;

    if (!userRow) {
      throw new InternalSurveyError(
        404,
        'TARGET_USER_NOT_FOUND',
        `No user matching "${rawTarget}" was found on platform ${contextPlatformId}.`
      );
    }
    targetUserId = userRow.id;
    targetUsername = userRow.username;
    targetEmail = userRow.email;
  } else {
    targetUserId = null;
  }

  const rawQuestions = Array.isArray(body.questions) ? (body.questions as InternalSurveyQuestionInput[]) : [];
  if (rawQuestions.length === 0 || rawQuestions.length > 30) {
    throw new InternalSurveyError(400, 'INVALID_QUESTIONS', 'Add between 1 and 30 survey questions.');
  }

  const normalizedQuestions = rawQuestions.map((q, index) => {
    const questionText = typeof q?.questionText === 'string' ? q.questionText.trim() : '';
    if (questionText.length < 2 || questionText.length > 500) {
      throw new InternalSurveyError(
        400,
        'INVALID_QUESTION_TEXT',
        `Question ${index + 1} must be between 2 and 500 characters.`
      );
    }

    const questionType: InternalSurveyQuestionType =
      q?.questionType === 'screener' || q?.questionType === 'quality_check' || q?.questionType === 'regular'
        ? q.questionType
        : 'regular';

    const answerFormat: InternalSurveyAnswerFormat =
      q?.answerFormat === 'text' || q?.answerFormat === 'single_choice' ? q.answerFormat : 'single_choice';

    const dedupOptions: string[] = [];
    const seenLower = new Set<string>();
    for (const opt of Array.isArray(q?.options) ? q.options : []) {
      const cleaned = String(opt).trim();
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        dedupOptions.push(cleaned);
      }
    }

    if (answerFormat === 'single_choice' && dedupOptions.length < 2) {
      throw new InternalSurveyError(
        400,
        'INVALID_OPTIONS',
        `Question ${index + 1} (${questionText.slice(0, 40)}) needs at least 2 answer choices.`
      );
    }

    let expectedAnswers = parseExpectedAnswers(q?.expectedAnswers);
    if (questionType === 'screener' || questionType === 'quality_check') {
      if (expectedAnswers.length === 0) {
        throw new InternalSurveyError(
          400,
          'MISSING_EXPECTED_ANSWER',
          `Question ${index + 1} (${questionType === 'screener' ? 'Smart Screener' : 'Quality Check'}) requires at least one qualifying/expected answer.`
        );
      }
      if (answerFormat === 'single_choice') {
        const matchedCanonical: string[] = [];
        for (const exp of expectedAnswers) {
          const optMatch = dedupOptions.find((opt) => opt.toLowerCase() === exp.toLowerCase());
          if (!optMatch) {
            throw new InternalSurveyError(
              400,
              'INVALID_EXPECTED_ANSWER',
              `Question ${index + 1} expected answer "${exp}" must match one of its choices.`
            );
          }
          if (!matchedCanonical.includes(optMatch)) {
            matchedCanonical.push(optMatch);
          }
        }
        expectedAnswers = matchedCanonical;
      }
    } else {
      expectedAnswers = [];
    }

    let qualityWeight = 0;
    if (questionType === 'quality_check') {
      const rawWeight =
        q?.qualityWeight === undefined || q?.qualityWeight === null || String(q.qualityWeight).trim() === ''
          ? 5
          : Math.trunc(Number(q.qualityWeight));
      if (!Number.isFinite(rawWeight) || rawWeight < 1 || rawWeight > 1000) {
        throw new InternalSurveyError(
          400,
          'INVALID_QUALITY_WEIGHT',
          `Question ${index + 1} quality check heat weight must be a whole number between 1 and 1000.`
        );
      }
      qualityWeight = rawWeight;
    }

    const questionId = typeof q?.id === 'string' && q.id.trim() ? q.id.trim() : crypto.randomUUID();
    return {
      id: questionId,
      sortOrder: index,
      questionText,
      questionType,
      answerFormat,
      options: answerFormat === 'single_choice' ? dedupOptions : [],
      expectedAnswers,
      qualityWeight,
    };
  });

  return {
    scope,
    platformId,
    targetUserId,
    targetUsername,
    targetEmail,
    title,
    description,
    rewardP,
    rewardXp,
    screenoutRewardP,
    screenoutRewardXp,
    screenoutMinPct,
    estimatedMinutes,
    quota,
    qualityThreshold,
    expiresAt,
    isActive: body.isActive !== false,
    isOnboarding: Boolean(body.isOnboarding),
    onboardingProfileMapping: safeJson<Record<string, string>>(body.onboardingProfileMapping, {}),
    questions: normalizedQuestions,
  };
}

async function hydrateAdminSurvey(row: Record<string, unknown>): Promise<AdminInternalSurvey> {
  const surveyId = String(row.id);
  const questionRows = (await db
    .prepare(
      `SELECT id, sort_order, question_text, question_type, answer_format, options_json, expected_answer, quality_weight
       FROM internal_survey_questions
       WHERE survey_id = ?
       ORDER BY sort_order ASC`
    )
    .all(surveyId)) as Array<Record<string, unknown>>;

  const stats = (await db
    .prepare(
      `SELECT
         SUM(CASE WHEN outcome = 'screened_out' THEN 1 ELSE 0 END) AS screened_out_count,
         SUM(CASE WHEN outcome = 'failed_quality' THEN 1 ELSE 0 END) AS failed_quality_count
       FROM internal_survey_completions
       WHERE survey_id = ?`
    )
    .get(surveyId)) as { screened_out_count: number | null; failed_quality_count: number | null } | undefined;

  const questions: AdminInternalSurveyQuestion[] = questionRows.map((q) => ({
    id: String(q.id),
    sortOrder: Number(q.sort_order),
    questionText: String(q.question_text),
    questionType: String(q.question_type) as InternalSurveyQuestionType,
    answerFormat: String(q.answer_format) as InternalSurveyAnswerFormat,
    options: safeJsonArray(q.options_json),
    expectedAnswers: parseExpectedAnswers(q.expected_answer),
    qualityWeight: String(q.question_type) === 'quality_check' ? Math.max(1, Number(q.quality_weight ?? 5)) : 0,
  }));

  return {
    id: surveyId,
    platformId: row.platform_id ? String(row.platform_id) : null,
    scope: String(row.scope) as InternalSurveyScope,
    targetUserId: row.target_user_id ? String(row.target_user_id) : null,
    targetUsername: row.target_username ? String(row.target_username) : null,
    targetEmail: row.target_email ? String(row.target_email) : null,
    title: String(row.title),
    description: String(row.description ?? ''),
    rewardP: Number(row.reward_p),
    rewardXp: Number(row.reward_xp),
    screenoutRewardP: Math.max(0, Number(row.screenout_reward_p ?? 0)),
    screenoutRewardXp: Math.max(0, Number(row.screenout_reward_xp ?? 0)),
    screenoutMinPct: Math.max(0, Math.min(100, Number(row.screenout_min_pct ?? 0))),
    estimatedMinutes: Number(row.estimated_minutes),
    quota: row.quota === null || row.quota === undefined ? null : Number(row.quota),
    completionsCount: Number(row.completions_count ?? 0),
    qualityThreshold: Math.max(1, Number(row.quality_threshold ?? 10)),
    screenedOutCount: Number(stats?.screened_out_count ?? 0),
    failedQualityCount: Number(stats?.failed_quality_count ?? 0),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    isActive: Boolean(row.is_active),
    isOnboarding: Boolean(row.is_onboarding),
    onboardingProfileMapping: safeJson<Record<string, string>>(row.onboarding_profile_mapping_json, {}),
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: String(row.created_at),
    questions,
  };
}

export async function listAdminInternalSurveys(platformId: string): Promise<AdminInternalSurvey[]> {
  const rows = (await db
    .prepare(
      `SELECT s.*, u.username AS target_username, u.email AS target_email
       FROM internal_surveys s
       LEFT JOIN platform_users u ON u.id = s.target_user_id
       WHERE COALESCE(s.is_community, 0) = 0
         AND (s.scope = 'global' OR s.platform_id = ?)
       ORDER BY s.created_at DESC`
    )
    .all(platformId)) as Array<Record<string, unknown>>;

  return Promise.all(rows.map(hydrateAdminSurvey));
}

export async function getAdminInternalSurveyById(surveyId: string): Promise<AdminInternalSurvey | null> {
  const row = (await db
    .prepare(
      `SELECT s.*, u.username AS target_username, u.email AS target_email
       FROM internal_surveys s
       LEFT JOIN platform_users u ON u.id = s.target_user_id
       WHERE s.id = ?`
    )
    .get(surveyId)) as Record<string, unknown> | undefined;
  return row ? hydrateAdminSurvey(row) : null;
}

export async function getAdminInternalSurveyResponses(
  platformId: string,
  surveyId: string
): Promise<AdminInternalSurveyResponses> {
  const survey = await getAdminInternalSurveyById(surveyId);
  if (!survey || (survey.scope !== 'global' && survey.platformId !== platformId)) {
    throw new InternalSurveyError(404, 'INTERNAL_SURVEY_NOT_FOUND', 'Internal survey not found.');
  }

  const rows = (await db
    .prepare(
      `SELECT c.id, c.user_id, c.platform_id, c.answers_json, c.outcome,
              c.quality_score, c.reward_credited, c.xp_credited, c.created_at,
              u.username, u.email
       FROM internal_survey_completions c
       LEFT JOIN platform_users u ON u.id = c.user_id AND u.platform_id = c.platform_id
       WHERE c.survey_id = ?
         AND (? = 'global' OR c.platform_id = ?)
       ORDER BY c.created_at DESC
       LIMIT 200`
    )
    .all(surveyId, survey.scope, platformId)) as Array<Record<string, unknown>>;

  const responses: AdminInternalSurveyResponseEntry[] = rows.map((r) => {
    let parsedAnswers: Record<string, string> = {};
    if (typeof r.answers_json === 'string' && r.answers_json.trim()) {
      try {
        const obj = JSON.parse(r.answers_json);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          for (const [k, v] of Object.entries(obj)) {
            parsedAnswers[String(k)] = String(v ?? '');
          }
        }
      } catch {
        parsedAnswers = {};
      }
    }
    return {
      id: String(r.id),
      userId: String(r.user_id),
      platformId: String(r.platform_id),
      username: r.username ? String(r.username) : String(r.user_id),
      email: r.email ? String(r.email) : '',
      outcome: String(r.outcome) as AdminInternalSurveyResponseEntry['outcome'],
      qualityScore: Number(r.quality_score ?? 0),
      rewardCredited: Number(r.reward_credited ?? 0),
      xpCredited: Number(r.xp_credited ?? 0),
      answers: parsedAnswers,
      createdAt: String(r.created_at),
    };
  });

  const questionBreakdown = survey.questions.map((q) => {
    const countMap = new Map<string, number>();
    for (const opt of q.options) {
      countMap.set(opt, 0);
    }
    let totalAnswers = 0;
    for (const entry of responses) {
      const val = entry.answers[q.id];
      if (typeof val === 'string' && val.trim()) {
        totalAnswers += 1;
        if (q.answerFormat === 'single_choice') {
          countMap.set(val, (countMap.get(val) ?? 0) + 1);
        }
      }
    }
    return {
      questionId: q.id,
      questionText: q.questionText,
      questionType: q.questionType,
      answerFormat: q.answerFormat,
      qualityWeight: q.qualityWeight,
      totalAnswers,
      choiceCounts: Array.from(countMap.entries()).map(([option, count]) => ({ option, count })),
    };
  });

  return { survey, questionBreakdown, responses };
}

export async function createInternalSurvey(
  input: NormalizedInternalSurveyInput,
  staffId: string
): Promise<AdminInternalSurvey> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.transaction(async () => {
    await db
      .prepare(
        `INSERT INTO internal_surveys (
           id, platform_id, scope, target_user_id, title, description,
           reward_p, reward_xp, screenout_reward_p, screenout_reward_xp, screenout_min_pct,
           estimated_minutes, quota, completions_count,
           quality_threshold, expires_at, is_active, is_onboarding, onboarding_profile_mapping_json, created_by, created_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.platformId,
        input.scope,
        input.targetUserId,
        input.title,
        input.description,
        input.rewardP,
        input.rewardXp,
        input.screenoutRewardP,
        input.screenoutRewardXp,
        input.screenoutMinPct,
        input.estimatedMinutes,
        input.quota,
        input.qualityThreshold,
        input.expiresAt,
        input.isActive ? 1 : 0,
        input.isOnboarding ? 1 : 0,
        JSON.stringify(input.onboardingProfileMapping ?? {}),
        staffId,
        now
      );

    const insertQ = db.prepare(
      `INSERT INTO internal_survey_questions (
         id, survey_id, sort_order, question_text, question_type, answer_format, options_json, expected_answer, quality_weight
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const q of input.questions) {
      await insertQ.run(
        q.id,
        id,
        q.sortOrder,
        q.questionText,
        q.questionType,
        q.answerFormat,
        JSON.stringify(q.options),
        serializeExpectedAnswers(q.expectedAnswers),
        q.qualityWeight
      );
    }
  });

  return (await getAdminInternalSurveyById(id))!;
}

export async function seedSampleInternalSurveys(
  platformId: string,
  staffId: string
): Promise<{ createdCount: number; skippedCount: number; surveys: AdminInternalSurvey[] }> {
  const existingTitlesRows = (await db
    .prepare(
      `SELECT LOWER(TRIM(title)) AS title_key
       FROM internal_surveys
       WHERE scope = 'platform' AND platform_id = ?`
    )
    .all(platformId)) as Array<{ title_key: string }>;
  const existingTitles = new Set(existingTitlesRows.map((r) => r.title_key));

  const samplePayloads: Array<Record<string, unknown>> = [
    {
      scope: 'platform',
      title: 'Consumer Tech Trends',
      description: 'Share how you shop for, upgrade, and evaluate everyday consumer electronics.',
      rewardP: 150,
      rewardXp: 50,
      screenoutRewardP: 15,
      screenoutRewardXp: 5,
      screenoutMinPct: 25,
      estimatedMinutes: 5,
      quota: 250,
      qualityThreshold: 10,
      isActive: true,
      questions: [
        {
          questionText: 'Do you purchase or upgrade consumer electronics at least occasionally?',
          questionType: 'screener',
          answerFormat: 'single_choice',
          options: ['Yes, several times a year', 'Occasionally', 'Never'],
          expectedAnswers: ['Yes, several times a year', 'Occasionally'],
        },
        {
          questionText: 'Which device category is next on your upgrade list?',
          questionType: 'regular',
          answerFormat: 'single_choice',
          options: ['Smartphones', 'Laptops & PCs', 'Audio & Wearables', 'Home Entertainment'],
          expectedAnswers: [],
        },
        {
          questionText: 'Quality Check: Please select "Cobalt" below to confirm you are reading carefully.',
          questionType: 'quality_check',
          answerFormat: 'single_choice',
          options: ['Crimson', 'Cobalt', 'Emerald'],
          expectedAnswers: ['Cobalt'],
          qualityWeight: 10,
        },
        {
          questionText: 'What single feature matters most in your next tech purchase?',
          questionType: 'regular',
          answerFormat: 'text',
          options: [],
          expectedAnswers: [],
        },
      ],
    },
    {
      scope: 'platform',
      title: 'Lifestyle & Wellness',
      description: 'Quick check-in on daily routines, sleep habits, and wellness priorities.',
      rewardP: 250,
      rewardXp: 80,
      screenoutRewardP: 0,
      screenoutRewardXp: 0,
      screenoutMinPct: 0,
      estimatedMinutes: 8,
      quota: 200,
      qualityThreshold: 10,
      isActive: true,
      questions: [
        {
          questionText: 'How often do you follow an active fitness or wellness routine?',
          questionType: 'screener',
          answerFormat: 'single_choice',
          options: ['Daily', '3–5 times a week', '1–2 times a week', 'Rarely or never'],
          expectedAnswers: ['Daily', '3–5 times a week', '1–2 times a week'],
        },
        {
          questionText: 'Which wellness area is your highest focus right now?',
          questionType: 'regular',
          answerFormat: 'single_choice',
          options: ['Physical Fitness', 'Sleep & Recovery', 'Nutrition & Hydration', 'Mental Mindfulness'],
          expectedAnswers: [],
        },
        {
          questionText: 'Attention Check: Please select "Wednesday" as your response.',
          questionType: 'quality_check',
          answerFormat: 'single_choice',
          options: ['Monday', 'Wednesday', 'Friday'],
          expectedAnswers: ['Wednesday'],
          qualityWeight: 10,
        },
      ],
    },
    {
      scope: 'platform',
      title: 'Financial Habits 2026',
      description: 'Research study on digital banking, budgeting apps, and subscription tracking.',
      rewardP: 500,
      rewardXp: 150,
      screenoutRewardP: 25,
      screenoutRewardXp: 10,
      screenoutMinPct: 30,
      estimatedMinutes: 12,
      quota: 150,
      qualityThreshold: 10,
      isActive: true,
      questions: [
        {
          questionText: 'Do you actively manage a personal budget, savings account, or investments?',
          questionType: 'screener',
          answerFormat: 'single_choice',
          options: ['Yes, actively', 'Somewhat', 'No'],
          expectedAnswers: ['Yes, actively', 'Somewhat'],
        },
        {
          questionText: 'Which banking experience do you prefer for everyday spending?',
          questionType: 'regular',
          answerFormat: 'single_choice',
          options: ['App-only digital bank', 'Traditional high-street bank', 'A mix of both'],
          expectedAnswers: [],
        },
        {
          questionText: 'Verification Check: Choose "Forty-Two" from the options below.',
          questionType: 'quality_check',
          answerFormat: 'single_choice',
          options: ['Twelve', 'Forty-Two', 'Ninety'],
          expectedAnswers: ['Forty-Two'],
          qualityWeight: 10,
        },
        {
          questionText: 'How do you track recurring monthly subscriptions?',
          questionType: 'regular',
          answerFormat: 'single_choice',
          options: ['Budgeting app', 'Spreadsheet', 'Bank alerts', 'I do not track them'],
          expectedAnswers: [],
        },
      ],
    },
    {
      scope: 'platform',
      title: 'Gaming Preferences',
      description: 'Tell us which platforms you play on and what keeps you coming back.',
      rewardP: 100,
      rewardXp: 30,
      screenoutRewardP: 0,
      screenoutRewardXp: 0,
      screenoutMinPct: 0,
      estimatedMinutes: 3,
      quota: 300,
      qualityThreshold: 10,
      isActive: true,
      questions: [
        {
          questionText: 'Do you play video games on PC, console, or mobile at least once a week?',
          questionType: 'screener',
          answerFormat: 'single_choice',
          options: ['Yes', 'No'],
          expectedAnswers: ['Yes'],
        },
        {
          questionText: 'Which platform gets the majority of your gaming time?',
          questionType: 'regular',
          answerFormat: 'single_choice',
          options: ['PC', 'Console (PlayStation / Xbox / Switch)', 'Mobile'],
          expectedAnswers: [],
        },
        {
          questionText: 'What motivates you most when starting a new game?',
          questionType: 'regular',
          answerFormat: 'single_choice',
          options: ['Competitive ranked play', 'Story & world-building', 'Playing with friends', 'Quick casual sessions'],
          expectedAnswers: [],
        },
      ],
    },
  ];

  const created: AdminInternalSurvey[] = [];
  let skippedCount = 0;

  for (const payload of samplePayloads) {
    const titleKey = String(payload.title).trim().toLowerCase();
    if (existingTitles.has(titleKey)) {
      skippedCount += 1;
      continue;
    }
    const normalized = await validateAndNormalizeInternalSurveyInput(payload, platformId);
    const survey = await createInternalSurvey(normalized, staffId);
    existingTitles.add(titleKey);
    created.push(survey);
  }

  return {
    createdCount: created.length,
    skippedCount,
    surveys: created,
  };
}

export async function seedSampleOnboardingSurvey(
  platformId: string,
  staffId: string
): Promise<AdminInternalSurvey> {
  const existing = (await db
    .prepare(`SELECT id FROM internal_surveys WHERE platform_id = ? AND is_onboarding = 1 LIMIT 1`)
    .get(platformId)) as { id: string } | undefined;
  if (existing) {
    await db.prepare(`UPDATE platforms SET onboarding_survey_id = ?, onboarding_enabled = 1 WHERE id = ?`).run(
      existing.id,
      platformId
    );
    return (await getAdminInternalSurveyById(existing.id))!;
  }

  const payload: Record<string, unknown> = {
    scope: 'platform',
    title: 'Welcome Onboarding & Research Profile',
    description: 'Complete this quick 2-minute screener to set up your survey research demographics and unlock full access to SocialSurveys.',
    rewardP: 100,
    rewardXp: 250,
    screenoutRewardP: 0,
    screenoutRewardXp: 0,
    screenoutMinPct: 0,
    estimatedMinutes: 2,
    quota: null,
    qualityThreshold: 10,
    isActive: true,
    isOnboarding: true,
    questions: [
      {
        questionText: 'Which country are you primarily located in?',
        questionType: 'regular',
        answerFormat: 'single_choice',
        options: [
          'United Kingdom (GB)',
          'United States (US)',
          'Canada (CA)',
          'Australia (AU)',
          'Ireland (IE)',
          'Germany (DE)',
          'France (FR)',
          'Other',
        ],
        expectedAnswers: [],
      },
      {
        questionText: 'What is your birth year?',
        questionType: 'regular',
        answerFormat: 'single_choice',
        options: [
          '2000 – 2006 (18-24)',
          '1990 – 1999 (25-34)',
          '1980 – 1989 (35-44)',
          '1970 – 1979 (45-54)',
          '1960 – 1969 (55-64)',
          'Before 1960 (65+)',
        ],
        expectedAnswers: [],
      },
      {
        questionText: 'What is your gender identity?',
        questionType: 'regular',
        answerFormat: 'single_choice',
        options: ['Female', 'Male', 'Non-binary', 'Prefer not to say'],
        expectedAnswers: [],
      },
      {
        questionText: 'What is your primary language?',
        questionType: 'regular',
        answerFormat: 'single_choice',
        options: ['English', 'Spanish', 'French', 'German', 'Portuguese', 'Other'],
        expectedAnswers: [],
      },
      {
        questionText: 'What is your highest completed education level?',
        questionType: 'regular',
        answerFormat: 'single_choice',
        options: [
          'Secondary / High School',
          'Vocational / Trade',
          'Some College / Associate',
          "Bachelor's Degree",
          "Master's Degree",
          'Doctorate / PhD',
          'Prefer not to say',
        ],
        expectedAnswers: [],
      },
      {
        questionText: 'What is your current employment status?',
        questionType: 'regular',
        answerFormat: 'single_choice',
        options: [
          'Employed Full-Time',
          'Employed Part-Time',
          'Self-Employed / Freelance',
          'Student',
          'Homemaker',
          'Retired',
          'Unemployed',
          'Prefer not to say',
        ],
        expectedAnswers: [],
      },
      {
        questionText: 'What is your approximate annual household income band?',
        questionType: 'regular',
        answerFormat: 'single_choice',
        options: ['Under 20k', '20k – 40k', '40k – 75k', '75k – 120k', '120k+', 'Prefer not to say'],
        expectedAnswers: [],
      },
      {
        questionText: 'Which topics or categories interest you most?',
        questionType: 'regular',
        answerFormat: 'single_choice',
        options: [
          'Gaming & Tech',
          'Finance & Investing',
          'Shopping & Lifestyle',
          'Travel & Adventure',
          'Fitness & Wellness',
          'Entertainment & Streaming',
        ],
        expectedAnswers: [],
      },
    ],
  };

  const normalized = await validateAndNormalizeInternalSurveyInput(payload, platformId);
  const survey = await createInternalSurvey(normalized, staffId);
  await db.prepare(`UPDATE platforms SET onboarding_survey_id = ?, onboarding_enabled = 1 WHERE id = ?`).run(
    survey.id,
    platformId
  );
  return survey;
}

export async function updateInternalSurvey(
  surveyId: string,
  input: NormalizedInternalSurveyInput
): Promise<AdminInternalSurvey> {
  await db.transaction(async () => {
    await db
      .prepare(
        `UPDATE internal_surveys
         SET platform_id = ?,
             scope = ?,
             target_user_id = ?,
             title = ?,
             description = ?,
             reward_p = ?,
             reward_xp = ?,
             screenout_reward_p = ?,
             screenout_reward_xp = ?,
             screenout_min_pct = ?,
             estimated_minutes = ?,
             quota = ?,
             quality_threshold = ?,
             expires_at = ?,
             is_active = ?,
             is_onboarding = ?,
             onboarding_profile_mapping_json = ?
         WHERE id = ?`
      )
      .run(
        input.platformId,
        input.scope,
        input.targetUserId,
        input.title,
        input.description,
        input.rewardP,
        input.rewardXp,
        input.screenoutRewardP,
        input.screenoutRewardXp,
        input.screenoutMinPct,
        input.estimatedMinutes,
        input.quota,
        input.qualityThreshold,
        input.expiresAt,
        input.isActive ? 1 : 0,
        input.isOnboarding ? 1 : 0,
        JSON.stringify(input.onboardingProfileMapping ?? {}),
        surveyId
      );

    await db.prepare(`DELETE FROM internal_survey_questions WHERE survey_id = ?`).run(surveyId);

    const insertQ = db.prepare(
      `INSERT INTO internal_survey_questions (
         id, survey_id, sort_order, question_text, question_type, answer_format, options_json, expected_answer, quality_weight
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const q of input.questions) {
      await insertQ.run(
        q.id,
        surveyId,
        q.sortOrder,
        q.questionText,
        q.questionType,
        q.answerFormat,
        JSON.stringify(q.options),
        serializeExpectedAnswers(q.expectedAnswers),
        q.qualityWeight
      );
    }
  });

  return (await getAdminInternalSurveyById(surveyId))!;
}

async function getUserEffectiveBoostPct(platformId: string, userId: string): Promise<number> {
  const userRow = (await db
    .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ?`)
    .get(platformId, userId)) as { level: number } | undefined;
  const resolved = await resolveConfigForUser(platformId, userId, userRow?.level ?? 1);
  return Math.max(0, Number(resolved.effective.boost.pct ?? 0));
}

function toUserSummary(
  row: Record<string, unknown>,
  questionCount: number,
  hasScreener: boolean,
  boostPct = 0
): InternalSurveySummary {
  const quota = row.quota === null || row.quota === undefined ? null : Number(row.quota);
  const completionsCount = Number(row.completions_count ?? 0);
  const baseRewardP = Math.max(0, Number(row.reward_p ?? 0));
  const boostBonusP = boostPct > 0 ? Math.max(0, Math.round((baseRewardP * boostPct) / 100)) : 0;
  return {
    id: String(row.id),
    scope: String(row.scope) as InternalSurveyScope,
    title: String(row.title),
    description: String(row.description ?? ''),
    rewardP: baseRewardP + boostBonusP,
    baseRewardP,
    boostPct,
    rewardXp: Number(row.reward_xp),
    estimatedMinutes: Number(row.estimated_minutes),
    quota,
    completionsCount,
    remainingQuota: quota === null ? null : Math.max(0, quota - completionsCount),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    questionCount,
    hasScreener,
    isOnboarding: Boolean(row.is_onboarding),
    createdAt: String(row.created_at),
  };
}

export async function listVisibleInternalSurveysForUser(
  platformId: string,
  userId: string
): Promise<InternalSurveySummary[]> {
  const boostPct = await getUserEffectiveBoostPct(platformId, userId);

  const userRow = (await db
    .prepare(`SELECT onboarding_completed FROM platform_users WHERE platform_id = ? AND id = ?`)
    .get(platformId, userId)) as { onboarding_completed?: number } | undefined;
  const platRow = (await db
    .prepare(`SELECT onboarding_enabled, onboarding_survey_id FROM platforms WHERE id = ?`)
    .get(platformId)) as { onboarding_enabled?: number; onboarding_survey_id?: string } | undefined;

  const onboardingActive = Boolean(
    platRow?.onboarding_enabled && platRow?.onboarding_survey_id && (userRow?.onboarding_completed ?? 1) === 0
  );

  const rows = (await db
    .prepare(
      `SELECT s.*,
              (SELECT COUNT(*) FROM internal_survey_questions q WHERE q.survey_id = s.id) AS question_count,
              (SELECT COUNT(*) FROM internal_survey_questions q WHERE q.survey_id = s.id AND q.question_type = 'screener') AS screener_count
       FROM internal_surveys s
       WHERE s.is_active = 1
         AND COALESCE(s.is_community, 0) = 0
         AND (
           s.scope = 'global'
           OR (s.scope = 'platform' AND s.platform_id = ?)
           OR (s.scope = 'user' AND s.platform_id = ? AND s.target_user_id = ?)
         )
         AND NOT EXISTS (
           SELECT 1 FROM internal_survey_completions c
           WHERE c.survey_id = s.id AND c.user_id = ?
         )
       ORDER BY
         CASE s.scope WHEN 'user' THEN 0 WHEN 'platform' THEN 1 ELSE 2 END,
         s.created_at DESC`
    )
    .all(platformId, platformId, userId, userId)) as Array<Record<string, unknown>>;

  const activeRows = rows.filter((row) => !isSurveyExpired(row.expires_at) && !isQuotaReached(row.quota, row.completions_count));

  if (onboardingActive) {
    return activeRows
      .filter((r) => r.id === platRow!.onboarding_survey_id)
      .map((row) => toUserSummary(row, Number(row.question_count ?? 0), Number(row.screener_count ?? 0) > 0, boostPct));
  }

  return activeRows
    .filter((r) => !Boolean(r.is_onboarding) && r.id !== platRow?.onboarding_survey_id)
    .map((row) => toUserSummary(row, Number(row.question_count ?? 0), Number(row.screener_count ?? 0) > 0, boostPct));
}

async function getEligibleSurveyRowForUser(
  platformId: string,
  userId: string,
  surveyId: string
): Promise<Record<string, unknown>> {
  const row = (await db
    .prepare(
      `SELECT *
       FROM internal_surveys
       WHERE id = ?
         AND COALESCE(is_community, 0) = 0
         AND (
           scope = 'global'
           OR (scope = 'platform' AND platform_id = ?)
           OR (scope = 'user' AND platform_id = ? AND target_user_id = ?)
         )`
    )
    .get(surveyId, platformId, platformId, userId)) as Record<string, unknown> | undefined;

  if (!row || !row.is_active) {
    throw new InternalSurveyError(404, 'INTERNAL_SURVEY_NOT_FOUND', 'Survey not found or no longer active.');
  }
  if (isSurveyExpired(row.expires_at)) {
    throw new InternalSurveyError(410, 'INTERNAL_SURVEY_EXPIRED', 'This survey has expired.');
  }
  if (isQuotaReached(row.quota, row.completions_count)) {
    throw new InternalSurveyError(409, 'INTERNAL_SURVEY_QUOTA_FULL', 'This survey has reached its response quota.');
  }

  const alreadyDone = (await db
    .prepare(`SELECT outcome FROM internal_survey_completions WHERE survey_id = ? AND user_id = ?`)
    .get(surveyId, userId)) as { outcome: string } | undefined;

  if (alreadyDone) {
    throw new InternalSurveyError(
      409,
      'INTERNAL_SURVEY_ALREADY_ATTEMPTED',
      'You have already completed or attempted this survey.'
    );
  }

  return row;
}

export async function getInternalSurveyDetailForUser(
  platformId: string,
  userId: string,
  surveyId: string
): Promise<InternalSurveyDetail> {
  const boostPct = await getUserEffectiveBoostPct(platformId, userId);
  const row = await getEligibleSurveyRowForUser(platformId, userId, surveyId);
  const qRows = (await db
    .prepare(
      `SELECT id, sort_order, question_text, question_type, answer_format, options_json
       FROM internal_survey_questions
       WHERE survey_id = ?
       ORDER BY sort_order ASC`
    )
    .all(surveyId)) as Array<Record<string, unknown>>;

  // Never expose expected_answer or reveal which main question is a quality_check
  const questions: InternalSurveyUserQuestion[] = qRows.map((q) => ({
    id: String(q.id),
    sortOrder: Number(q.sort_order),
    questionText: String(q.question_text),
    phase: String(q.question_type) === 'screener' ? 'screener' : 'main',
    answerFormat: String(q.answer_format) as InternalSurveyAnswerFormat,
    options: safeJsonArray(q.options_json),
  }));

  const hasScreener = qRows.some((q) => String(q.question_type) === 'screener');
  return {
    ...toUserSummary(row, questions.length, hasScreener, boostPct),
    questions,
  };
}

async function creditInternalSurveyReferral(
  platformId: string,
  userId: string,
  earnedAmount: number,
  referenceId: string
): Promise<void> {
  const user = (await db
    .prepare(`SELECT referred_by, level FROM platform_users WHERE platform_id = ? AND id = ?`)
    .get(platformId, userId)) as { referred_by: string | null; level: number } | undefined;

  if (!user?.referred_by || earnedAmount <= 0) return;

  const overlap = await checkReferralOverlap(platformId, userId, user.referred_by);
  if (overlap.hasOverlap) return;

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
      note: `Referral bonus (${effectiveReferralPct}% from internal survey)`,
      idempotencyKey: `fin_ref_${referenceId}`,
      metadata: { sourceUserId: userId, pct: effectiveReferralPct },
    });
  }
}

function matchesExpectedAnswer(q: Record<string, unknown>, answer: string): boolean {
  const expected = parseExpectedAnswers(q.expected_answer);
  if (expected.length === 0) return true;
  const normalizedAns = answer.trim().toLowerCase();
  return expected.some((exp) => exp.trim().toLowerCase() === normalizedAns);
}

function sanitizeSingleQuestionAnswer(q: Record<string, unknown>, rawAns: unknown): string {
  const cleanAns = typeof rawAns === 'string' ? rawAns.trim() : String(rawAns ?? '').trim();
  if (!cleanAns) return '';
  if (String(q.answer_format) === 'single_choice') {
    const validOptions = safeJsonArray(q.options_json);
    const matchedOpt = validOptions.find((opt) => opt.toLowerCase() === cleanAns.toLowerCase());
    if (!matchedOpt) {
      throw new InternalSurveyError(400, 'INVALID_ANSWER_OPTION', 'Selected answer is not a valid option.');
    }
    return matchedOpt;
  }
  return cleanAns.slice(0, 1000);
}

async function recordScreenerTermination(params: {
  platformId: string;
  userId: string;
  surveyRow: Record<string, unknown>;
  questionRows: Array<Record<string, unknown>>;
  failedQuestionIndex: number;
  answersMap: Record<string, string>;
}): Promise<{
  outcome: 'screened_out';
  creditedReward: number;
  creditedExp: number;
  balance?: number;
  xp?: number;
  level?: number;
  message: string;
}> {
  const { platformId, userId, surveyRow, questionRows, failedQuestionIndex, answersMap } = params;
  const surveyId = String(surveyRow.id);
  const configuredScreenoutP = Math.max(0, Number(surveyRow.screenout_reward_p ?? 0));
  const configuredScreenoutXp = Math.max(0, Number(surveyRow.screenout_reward_xp ?? 0));
  const requiredMinPct = Math.max(0, Math.min(100, Number(surveyRow.screenout_min_pct ?? 0)));

  // Past initial Smart Screener block: leading screeners are indices < first non-screener question
  const firstNonScreenerIndex = questionRows.findIndex((q) => String(q.question_type) !== 'screener');
  const gotPastPrescreen = firstNonScreenerIndex !== -1 && failedQuestionIndex > firstNonScreenerIndex;

  const answeredCount = Object.keys(answersMap).length;
  const completionPct =
    questionRows.length > 0 ? Math.min(100, Math.round((answeredCount / questionRows.length) * 100)) : 0;

  const qualifiesForScreenoutReward =
    gotPastPrescreen &&
    completionPct >= requiredMinPct &&
    (configuredScreenoutP > 0 || configuredScreenoutXp > 0);

  const screenoutCreditP = qualifiesForScreenoutReward ? configuredScreenoutP : 0;
  const screenoutCreditXp = qualifiesForScreenoutReward ? configuredScreenoutXp : 0;

  const completionId = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await db
      .prepare(
        `INSERT INTO internal_survey_completions (
           id, survey_id, platform_id, user_id, answers_json, outcome, passed_checks, quality_score, reward_credited, xp_credited, created_at
         )
         VALUES (?, ?, ?, ?, ?, 'screened_out', 0, 0, ?, ?, ?)`
      )
      .run(completionId, surveyId, platformId, userId, JSON.stringify(answersMap), screenoutCreditP, screenoutCreditXp, now);
  } catch {
    throw new InternalSurveyError(
      409,
      'INTERNAL_SURVEY_ALREADY_ATTEMPTED',
      'You have already attempted this survey.'
    );
  }

  if (screenoutCreditP > 0 || screenoutCreditXp > 0) {
    let tx;
    try {
      tx = await executeAtomicLedgerMutation({
        platformId,
        userId,
        txType: 'survey_credit',
        amount: screenoutCreditP,
        xpDelta: screenoutCreditXp,
        referenceType: 'internal_survey_screenout',
        referenceId: surveyId,
        idempotencyKey: `int_survey_so_${userId}_${surveyId}`,
        metadata: {
          scope: String(surveyRow.scope),
          title: String(surveyRow.title),
          outcome: 'screened_out',
          completionPct,
          screenoutCreditP,
          screenoutCreditXp,
        },
      });
    } catch (err) {
      await db.prepare(`DELETE FROM internal_survey_completions WHERE id = ?`).run(completionId);
      throw err;
    }

    if (!tx.duplicate && screenoutCreditP > 0) {
      await recordPlatformFinanceEvent({
        platformId,
        entryType: 'internal_survey_screenout',
        category: 'internal_survey',
        masterDeltaP: 0,
        userDeltaP: screenoutCreditP,
        poolDeltas: { surveys: -screenoutCreditP, users: screenoutCreditP },
        userId,
        referenceType: 'internal_survey_screenout',
        referenceId: surveyId,
        note: `Internal survey screen-out reward: ${String(surveyRow.title)} (Surveys -P${screenoutCreditP} → Users +P${screenoutCreditP})`,
        idempotencyKey: `fin_int_survey_so_${userId}_${surveyId}`,
        metadata: { scope: String(surveyRow.scope), completionPct, screenoutCreditXp },
      });
      await creditInternalSurveyReferral(platformId, userId, screenoutCreditP, `int_survey_so_${userId}_${surveyId}`);
    }

    const rewardSummary =
      screenoutCreditP > 0 && screenoutCreditXp > 0
        ? `+P${screenoutCreditP} and +${screenoutCreditXp} XP`
        : screenoutCreditP > 0
          ? `+P${screenoutCreditP}`
          : `+${screenoutCreditXp} XP`;

    return {
      outcome: 'screened_out',
      creditedReward: tx.duplicate ? 0 : screenoutCreditP,
      creditedExp: tx.duplicate ? 0 : screenoutCreditXp,
      balance: tx.balanceAfter,
      xp: tx.xpAfter,
      level: tx.levelAfter,
      message: `You didn't qualify for the rest of this survey, so ${rewardSummary} credited for your progress.`,
    };
  }

  return {
    outcome: 'screened_out',
    creditedReward: 0,
    creditedExp: 0,
    message: 'Based on your screening response, you do not qualify for this survey.',
  };
}

export async function checkInternalSurveyStep(params: {
  req: Request;
  platformId: string;
  userId: string;
  surveyId: string;
  questionId: string;
  answer: unknown;
  answers?: Record<string, unknown>;
}): Promise<InternalSurveyStepCheckResult> {
  const { req, platformId, userId, surveyId, questionId, answer, answers } = params;

  const userRow = (await db
    .prepare(`SELECT level, demographics FROM platform_users WHERE platform_id = ? AND id = ?`)
    .get(platformId, userId)) as { level: number; demographics: string } | undefined;

  if (!userRow) {
    throw new InternalSurveyError(404, 'USER_NOT_FOUND', 'User account not found.');
  }

  const platRow = (await db
    .prepare(`SELECT onboarding_enabled, onboarding_survey_id FROM platforms WHERE id = ?`)
    .get(platformId)) as { onboarding_enabled?: number; onboarding_survey_id?: string } | undefined;

  const surveyRow = await getEligibleSurveyRowForUser(platformId, userId, surveyId);
  const isOnboarding = Boolean(
    surveyRow.is_onboarding || (platRow?.onboarding_enabled && platRow?.onboarding_survey_id === surveyId)
  );

  if (!isOnboarding) {
    const resolved = await resolveConfigForUser(platformId, userId, userRow.level);
    const featureGate = resolved.effective.displaySettings['feature.internal_surveys'];
    if (featureGate?.type === 'hidden' || featureGate?.type === 'disabled') {
      throw new InternalSurveyError(
        422,
        'FEATURE_DISABLED',
        featureGate.unlockRequirement || 'Internal surveys are currently unavailable for your account.'
      );
    }
  }
  const questionRows = (await db
    .prepare(
      `SELECT id, sort_order, question_text, question_type, answer_format, options_json, expected_answer, quality_weight
       FROM internal_survey_questions
       WHERE survey_id = ?
       ORDER BY sort_order ASC`
    )
    .all(surveyId)) as Array<Record<string, unknown>>;

  const targetQuestion = questionRows.find((q) => String(q.id) === questionId);
  if (!targetQuestion) {
    throw new InternalSurveyError(404, 'QUESTION_NOT_FOUND', 'Survey question not found.');
  }

  const mergedRaw: Record<string, unknown> = {
    ...(answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {}),
    [questionId]: answer,
  };

  const sanitizedPartial: Record<string, string> = {};
  for (const q of questionRows) {
    const qId = String(q.id);
    if (mergedRaw[qId] === undefined || mergedRaw[qId] === null) continue;
    const clean = sanitizeSingleQuestionAnswer(q, mergedRaw[qId]);
    if (clean) {
      sanitizedPartial[qId] = clean;
    }
  }

  if (!sanitizedPartial[questionId]) {
    throw new InternalSurveyError(400, 'INCOMPLETE_ANSWER', 'Please provide an answer before continuing.');
  }

  // Immediate screener enforcement
  for (let idx = 0; idx < questionRows.length; idx++) {
    const q = questionRows[idx];
    if (String(q.question_type) !== 'screener') continue;
    const qId = String(q.id);
    const ans = sanitizedPartial[qId];
    if (!ans) continue;
    if (!matchesExpectedAnswer(q, ans)) {
      const term = await recordScreenerTermination({
        platformId,
        userId,
        surveyRow,
        questionRows,
        failedQuestionIndex: idx,
        answersMap: sanitizedPartial,
      });
      return {
        terminated: true,
        ...term,
      };
    }
  }

  // Weighted quality heat accumulation across quality checks answered so far
  const qualityThreshold = Math.max(1, Number(surveyRow.quality_threshold ?? 10));
  let qualityScore = 0;
  for (const q of questionRows) {
    if (String(q.question_type) !== 'quality_check') continue;
    const qId = String(q.id);
    const ans = sanitizedPartial[qId];
    if (!ans) continue;
    if (!matchesExpectedAnswer(q, ans)) {
      qualityScore += Math.max(1, Number(q.quality_weight ?? 5));
    }
  }

  if (qualityScore >= qualityThreshold) {
    const completionId = crypto.randomUUID();
    const now = new Date().toISOString();
    try {
      await db
        .prepare(
          `INSERT INTO internal_survey_completions (
             id, survey_id, platform_id, user_id, answers_json, outcome, passed_checks, quality_score, reward_credited, xp_credited, created_at
           )
           VALUES (?, ?, ?, ?, ?, 'failed_quality', 0, ?, 0, 0, ?)`
        )
        .run(completionId, surveyId, platformId, userId, JSON.stringify(sanitizedPartial), qualityScore, now);
    } catch {
      throw new InternalSurveyError(
        409,
        'INTERNAL_SURVEY_ALREADY_ATTEMPTED',
        'You have already attempted this survey.'
      );
    }

    const demographics = parseDemographics(userRow.demographics);
    await recordSecurityEventAndEvaluateRisk({
      req,
      platformId,
      userId,
      eventType: 'survey_complete',
      profileCountryCode: demographics.countryCode,
      metadata: {
        internalSurveyId: surveyId,
        outcome: 'failed_quality',
        qualityScore,
        qualityThreshold,
      },
    });

    return {
      terminated: true,
      outcome: 'failed_quality',
      creditedReward: 0,
      creditedExp: 0,
      message: 'Quality verification failed. Your responses reached the survey quality limit, so no reward was issued.',
    };
  }

  return { terminated: false };
}

async function applyOnboardingSurveyAnswers(params: {
  platformId: string;
  userId: string;
  questionRows: Array<Record<string, unknown>>;
  answers: Record<string, string>;
  mappingJson?: string | null;
}): Promise<{ completenessPct: number; location: string }> {
  const { platformId, userId, questionRows, answers, mappingJson } = params;
  const userRow = (await db
    .prepare(`SELECT location, demographics FROM platform_users WHERE platform_id = ? AND id = ?`)
    .get(platformId, userId)) as { location?: string; demographics?: string } | undefined;

  const currentDemo = parseDemographics(userRow?.demographics);
  const explicitMapping = safeJson<Record<string, string>>(mappingJson, {});
  const patch: Partial<StructuredDemographics> & { location?: string } = {};

  for (const q of questionRows) {
    const qId = String(q.id);
    const ans = answers[qId];
    if (!ans) continue;
    const qText = String(q.question_text || '').toLowerCase();
    const explicitField = explicitMapping[qId];

    if (
      explicitField === 'countryCode' ||
      (!explicitField && (qText.includes('country') || qText.includes('located') || qText.includes('residence')))
    ) {
      const match = ans.match(/\b([A-Z]{2})\b/);
      if (match) {
        patch.countryCode = match[1];
      } else if (ans.toLowerCase().includes('united kingdom') || ans.toLowerCase().includes('uk')) {
        patch.countryCode = 'GB';
      } else if (
        ans.toLowerCase().includes('united states') ||
        ans.toLowerCase().includes('usa') ||
        ans.toLowerCase().includes('us')
      ) {
        patch.countryCode = 'US';
      } else if (ans.toLowerCase().includes('canada')) {
        patch.countryCode = 'CA';
      } else if (ans.toLowerCase().includes('australia')) {
        patch.countryCode = 'AU';
      } else if (ans.toLowerCase().includes('ireland')) {
        patch.countryCode = 'IE';
      } else if (ans.toLowerCase().includes('germany')) {
        patch.countryCode = 'DE';
      } else if (ans.toLowerCase().includes('france')) {
        patch.countryCode = 'FR';
      }
      const cleanedLoc = ans.replace(/\([A-Z]{2}\)/g, '').trim();
      if (cleanedLoc && cleanedLoc.toLowerCase() !== 'other') {
        patch.location = cleanedLoc;
      } else if (patch.countryCode) {
        patch.location = patch.countryCode;
      }
    }

    if (explicitField === 'postalPrefix' || (!explicitField && (qText.includes('postal') || qText.includes('postcode') || qText.includes('zip')))) {
      patch.postalPrefix = ans.trim().toUpperCase().slice(0, 12);
    }

    if (explicitField === 'industry' || (!explicitField && qText.includes('industry'))) {
      patch.industry = ans.trim().slice(0, 64);
    }

    if (explicitField === 'householdSize' || (!explicitField && qText.includes('household size'))) {
      const sizeMatch = ans.match(/\d+/);
      if (sizeMatch) {
        const parsedSize = Math.min(20, Math.max(1, Number(sizeMatch[0])));
        if (Number.isFinite(parsedSize)) patch.householdSize = parsedSize;
      }
    }

    if (explicitField === 'hasChildren' || (!explicitField && (qText.includes('children') || qText.includes('dependents')))) {
      const lower = ans.toLowerCase();
      if (lower.includes('yes') || lower.includes('have children') || /\b[1-9]\b/.test(lower)) {
        patch.hasChildren = true;
      } else if (lower.includes('no') || lower.includes('none')) {
        patch.hasChildren = false;
      }
    }

    if (
      explicitField === 'birthYear' ||
      (!explicitField && (qText.includes('birth year') || qText.includes('born') || qText.includes('age')))
    ) {
      const yearMatch = ans.match(/\b(19\d{2}|20\d{2})\b/);
      if (yearMatch) {
        patch.birthYear = Number(yearMatch[1]);
      } else if (ans.includes('18-24') || ans.includes('2000')) {
        patch.birthYear = 2003;
      } else if (ans.includes('25-34') || ans.includes('1990')) {
        patch.birthYear = 1995;
      } else if (ans.includes('35-44') || ans.includes('1980')) {
        patch.birthYear = 1985;
      } else if (ans.includes('45-54') || ans.includes('1970')) {
        patch.birthYear = 1975;
      } else if (ans.includes('55-64') || ans.includes('1960')) {
        patch.birthYear = 1965;
      } else if (ans.includes('65+') || ans.includes('before 1960')) {
        patch.birthYear = 1958;
      }
    }

    if (explicitField === 'gender' || (!explicitField && qText.includes('gender'))) {
      const lower = ans.toLowerCase();
      if (lower.includes('female')) patch.gender = 'female';
      else if (lower.includes('male') && !lower.includes('female')) patch.gender = 'male';
      else if (lower.includes('non-binary') || lower.includes('non binary')) patch.gender = 'non_binary';
      else patch.gender = 'prefer_not_to_say';
    }

    if (explicitField === 'language' || (!explicitField && qText.includes('language'))) {
      const lower = ans.toLowerCase();
      if (lower.includes('english')) patch.language = 'en';
      else if (lower.includes('spanish')) patch.language = 'es';
      else if (lower.includes('french')) patch.language = 'fr';
      else if (lower.includes('german')) patch.language = 'de';
      else if (lower.includes('portuguese')) patch.language = 'pt';
      else patch.language = 'other';
    }

    if (
      explicitField === 'educationLevel' ||
      (!explicitField && (qText.includes('education') || qText.includes('degree')))
    ) {
      const lower = ans.toLowerCase();
      if (lower.includes('doctorate') || lower.includes('phd')) patch.educationLevel = 'doctorate';
      else if (lower.includes('master')) patch.educationLevel = 'masters';
      else if (lower.includes('bachelor')) patch.educationLevel = 'bachelors';
      else if (lower.includes('college') || lower.includes('associate')) patch.educationLevel = 'college';
      else if (lower.includes('vocational') || lower.includes('trade')) patch.educationLevel = 'vocational';
      else if (lower.includes('secondary') || lower.includes('high school')) patch.educationLevel = 'secondary';
      else patch.educationLevel = 'prefer_not_to_say';
    }

    if (
      explicitField === 'employmentStatus' ||
      (!explicitField && (qText.includes('employment') || qText.includes('work status')))
    ) {
      const lower = ans.toLowerCase();
      if (lower.includes('full-time') || lower.includes('full time')) patch.employmentStatus = 'employed_full_time';
      else if (lower.includes('part-time') || lower.includes('part time')) patch.employmentStatus = 'employed_part_time';
      else if (lower.includes('self-employed') || lower.includes('freelance')) patch.employmentStatus = 'self_employed';
      else if (lower.includes('student')) patch.employmentStatus = 'student';
      else if (lower.includes('retired')) patch.employmentStatus = 'retired';
      else if (lower.includes('homemaker')) patch.employmentStatus = 'homemaker';
      else if (lower.includes('unemployed')) patch.employmentStatus = 'unemployed';
      else patch.employmentStatus = 'prefer_not_to_say';
    }

    if (
      explicitField === 'householdIncomeBand' ||
      (!explicitField && (qText.includes('income') || qText.includes('salary')))
    ) {
      const lower = ans.toLowerCase();
      if (lower.includes('under 20k') || lower.includes('< 20k')) patch.householdIncomeBand = 'under_20k';
      else if (lower.includes('20k') && lower.includes('40k')) patch.householdIncomeBand = '20k_40k';
      else if (lower.includes('40k') && lower.includes('75k')) patch.householdIncomeBand = '40k_75k';
      else if (lower.includes('75k') && lower.includes('120k')) patch.householdIncomeBand = '75k_120k';
      else if (lower.includes('120k')) patch.householdIncomeBand = '120k_plus';
      else patch.householdIncomeBand = 'prefer_not_to_say';
    }

    if (
      explicitField === 'interests' ||
      (!explicitField && (qText.includes('interest') || qText.includes('hobbies') || qText.includes('topics')))
    ) {
      const items = ans
        .split(/[,&/]/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const cleanInterests = Array.from(new Set([...(currentDemo.interests || []), ...items])).slice(0, 15);
      patch.interests = cleanInterests;
    }
  }

  const merged = validateAndMergeDemographics(currentDemo, patch);
  const finalDemo = 'data' in merged ? merged.data : currentDemo;
  const completenessPct = computeProfileCompleteness(finalDemo);
  const location =
    patch.location ||
    userRow?.location ||
    (finalDemo.countryCode ? `Country: ${finalDemo.countryCode}` : 'United Kingdom');

  await db
    .prepare(
      `UPDATE platform_users
       SET location = ?,
           demographics = ?,
           profile_completeness_pct = ?,
           onboarding_completed = 1
       WHERE platform_id = ? AND id = ?`
    )
    .run(location, JSON.stringify(finalDemo), completenessPct, platformId, userId);

  return { completenessPct, location };
}

export async function submitInternalSurveyResponse(params: {
  req: Request;
  platformId: string;
  userId: string;
  surveyId: string;
  answers: Record<string, unknown>;
}): Promise<{
  outcome: InternalSurveyOutcome;
  message: string;
  creditedReward: number;
  creditedExp: number;
  balance?: number;
  xp?: number;
  level?: number;
  onboardingCompleted?: boolean;
  profileCompletenessPct?: number;
}> {
  const { req, platformId, userId, surveyId, answers } = params;

  const userRow = (await db
    .prepare(
      `SELECT level, demographics, profile_completeness_pct, onboarding_completed
       FROM platform_users
       WHERE platform_id = ? AND id = ?`
    )
    .get(platformId, userId)) as
    | { level: number; demographics: string; profile_completeness_pct: number; onboarding_completed?: number }
    | undefined;

  if (!userRow) {
    throw new InternalSurveyError(404, 'USER_NOT_FOUND', 'User account not found.');
  }

  const platRow = (await db
    .prepare(`SELECT onboarding_enabled, onboarding_survey_id, onboarding_funding_source FROM platforms WHERE id = ?`)
    .get(platformId)) as
    | { onboarding_enabled?: number; onboarding_survey_id?: string; onboarding_funding_source?: string }
    | undefined;

  const surveyRow = await getEligibleSurveyRowForUser(platformId, userId, surveyId);
  const isOnboarding = Boolean(
    surveyRow.is_onboarding || (platRow?.onboarding_enabled && platRow?.onboarding_survey_id === surveyId)
  );

  const resolved = await resolveConfigForUser(platformId, userId, userRow.level);
  if (!isOnboarding) {
    const featureGate = resolved.effective.displaySettings['feature.internal_surveys'];
    if (featureGate?.type === 'hidden' || featureGate?.type === 'disabled') {
      throw new InternalSurveyError(
        422,
        'FEATURE_DISABLED',
        featureGate.unlockRequirement || 'Internal surveys are currently unavailable for your account.'
      );
    }
  }
  const questionRows = (await db
    .prepare(
      `SELECT id, sort_order, question_text, question_type, answer_format, options_json, expected_answer, quality_weight
       FROM internal_survey_questions
       WHERE survey_id = ?
       ORDER BY sort_order ASC`
    )
    .all(surveyId)) as Array<Record<string, unknown>>;

  if (questionRows.length === 0) {
    throw new InternalSurveyError(400, 'SURVEY_HAS_NO_QUESTIONS', 'This survey has no configured questions.');
  }

  const sanitizedAnswers: Record<string, string> = {};
  for (const q of questionRows) {
    const qId = String(q.id);
    const cleanAns = sanitizeSingleQuestionAnswer(q, answers?.[qId]);
    if (!cleanAns) {
      throw new InternalSurveyError(400, 'INCOMPLETE_ANSWERS', 'Please answer all survey questions before submitting.');
    }
    sanitizedAnswers[qId] = cleanAns;
  }

  const qualityChecks = questionRows.filter((q) => String(q.question_type) === 'quality_check');

  for (let idx = 0; idx < questionRows.length; idx++) {
    const q = questionRows[idx];
    if (String(q.question_type) !== 'screener') continue;
    if (!matchesExpectedAnswer(q, sanitizedAnswers[String(q.id)])) {
      return recordScreenerTermination({
        platformId,
        userId,
        surveyRow,
        questionRows,
        failedQuestionIndex: idx,
        answersMap: sanitizedAnswers,
      });
    }
  }

  const qualityThreshold = Math.max(1, Number(surveyRow.quality_threshold ?? 10));
  let qualityScore = 0;
  for (const q of qualityChecks) {
    if (!matchesExpectedAnswer(q, sanitizedAnswers[String(q.id)])) {
      qualityScore += Math.max(1, Number(q.quality_weight ?? 5));
    }
  }

  if (qualityScore >= qualityThreshold) {
    const completionId = crypto.randomUUID();
    const now = new Date().toISOString();
    try {
      await db
        .prepare(
          `INSERT INTO internal_survey_completions (
             id, survey_id, platform_id, user_id, answers_json, outcome, passed_checks, quality_score, reward_credited, xp_credited, created_at
           )
           VALUES (?, ?, ?, ?, ?, 'failed_quality', 0, ?, 0, 0, ?)`
        )
        .run(completionId, surveyId, platformId, userId, JSON.stringify(sanitizedAnswers), qualityScore, now);
    } catch {
      throw new InternalSurveyError(
        409,
        'INTERNAL_SURVEY_ALREADY_ATTEMPTED',
        'You have already attempted this survey.'
      );
    }

    const demographics = parseDemographics(userRow.demographics);
    await recordSecurityEventAndEvaluateRisk({
      req,
      platformId,
      userId,
      eventType: 'survey_complete',
      profileCountryCode: demographics.countryCode,
      metadata: {
        internalSurveyId: surveyId,
        outcome: 'failed_quality',
        qualityScore,
        qualityThreshold,
      },
    });

    return {
      outcome: 'failed_quality',
      creditedReward: 0,
      creditedExp: 0,
      message: 'Quality verification failed. Your responses reached the survey quality limit, so no reward was issued.',
    };
  }

  const baseRewardP = Math.max(0, Number(surveyRow.reward_p ?? 0));
  const boostPct = Math.max(0, Number(resolved.effective.boost.pct ?? 0));
  const boostBonusP = boostPct > 0 ? Math.max(0, Math.round((baseRewardP * boostPct) / 100)) : 0;
  const rewardP = baseRewardP + boostBonusP;
  const rewardXp = Math.max(0, Number(surveyRow.reward_xp ?? 0));
  const completionId = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await db.transaction(async () => {
      const quotaUpdate = await db
        .prepare(
          `UPDATE internal_surveys
           SET completions_count = completions_count + 1
           WHERE id = ?
             AND is_active = 1
             AND (quota IS NULL OR completions_count < quota)`
        )
        .run(surveyId);

      if (Number(quotaUpdate.changes ?? 0) === 0) {
        throw new InternalSurveyError(409, 'INTERNAL_SURVEY_QUOTA_FULL', 'This survey just reached its completion quota.');
      }

      await db
        .prepare(
          `INSERT INTO internal_survey_completions (
             id, survey_id, platform_id, user_id, answers_json, outcome, passed_checks, quality_score, reward_credited, xp_credited, created_at
           )
           VALUES (?, ?, ?, ?, ?, 'completed', 1, ?, ?, ?, ?)`
        )
        .run(
          completionId,
          surveyId,
          platformId,
          userId,
          JSON.stringify(sanitizedAnswers),
          qualityScore,
          rewardP,
          rewardXp,
          now
        );
    });
  } catch (err) {
    if (err instanceof InternalSurveyError) {
      throw err;
    }
    throw new InternalSurveyError(
      409,
      'INTERNAL_SURVEY_ALREADY_ATTEMPTED',
      'You have already completed or attempted this survey.'
    );
  }

  let tx;
  try {
    tx = await executeAtomicLedgerMutation({
      platformId,
      userId,
      txType: 'survey_credit',
      amount: rewardP,
      xpDelta: rewardXp,
      referenceType: 'internal_survey_tool',
      referenceId: surveyId,
      idempotencyKey: `int_survey_${userId}_${surveyId}`,
      metadata: {
        scope: String(surveyRow.scope),
        title: String(surveyRow.title),
        baseRewardP,
        boostPct,
        boostBonusP,
        rewardP,
        rewardXp,
        qualityScore,
      },
    });
  } catch (err) {
    // Compensate completion & quota count if ledger mutation failed unexpectedly
    try {
      await db.transaction(async () => {
        await db.prepare(`DELETE FROM internal_survey_completions WHERE id = ?`).run(completionId);
        await db
          .prepare(
            `UPDATE internal_surveys
             SET completions_count = CASE WHEN completions_count > 1 THEN completions_count - 1 ELSE 0 END
             WHERE id = ?`
          )
          .run(surveyId);
      });
    } catch {
      // Best-effort compensation
    }
    throw err;
  }

  if (!tx.duplicate) {
    let newCompleteness = Number(userRow.profile_completeness_pct ?? 0);
    if (isOnboarding) {
      const applied = await applyOnboardingSurveyAnswers({
        platformId,
        userId,
        questionRows,
        answers: sanitizedAnswers,
        mappingJson: surveyRow.onboarding_profile_mapping_json as string | null | undefined,
      });
      newCompleteness = applied.completenessPct;
    }

    if (rewardP > 0) {
      const fundingSource = String(platRow?.onboarding_funding_source || 'perks_pool');
      const poolDeltas: Record<string, number> = { users: rewardP };
      let masterDeltaP = 0;

      if (isOnboarding) {
        if (fundingSource === 'perks_pool') {
          poolDeltas.perks = -rewardP;
        } else if (fundingSource === 'reserve_pool') {
          poolDeltas.reserve = -rewardP;
        } else if (fundingSource === 'master_balance') {
          masterDeltaP = -rewardP;
        } else {
          poolDeltas.surveys = -rewardP;
        }
      } else {
        if (baseRewardP > 0) poolDeltas.surveys = -baseRewardP;
        if (boostBonusP > 0) poolDeltas.booster = -boostBonusP;
      }

      await recordPlatformFinanceEvent({
        platformId,
        entryType: isOnboarding ? 'promo_survey_payout' : 'internal_survey_payout',
        category: isOnboarding ? 'marketing' : 'internal_survey',
        masterDeltaP,
        userDeltaP: rewardP,
        poolDeltas,
        userId,
        referenceType: 'internal_survey_tool',
        referenceId: surveyId,
        note: isOnboarding
          ? `Onboarding survey complete: ${String(surveyRow.title)} (Funded via ${fundingSource} → Users +P${rewardP})`
          : boostBonusP > 0
            ? `Internal survey: ${String(surveyRow.title)} (Surveys -P${baseRewardP}, Booster -P${boostBonusP} [+${boostPct}%] → Users +P${rewardP})`
            : `Internal survey: ${String(surveyRow.title)} (Surveys -P${baseRewardP} → Users +P${rewardP})`,
        idempotencyKey: `fin_int_survey_${userId}_${surveyId}`,
        metadata: {
          scope: String(surveyRow.scope),
          baseRewardP,
          boostPct,
          boostBonusP,
          rewardXp,
          isOnboarding,
        },
      });
    }
    const demographics = parseDemographics(userRow.demographics);
    const completenessPct = Number(userRow.profile_completeness_pct ?? computeProfileCompleteness(demographics));
    await recordSecurityEventAndEvaluateRisk({
      req,
      platformId,
      userId,
      eventType: 'survey_complete',
      profileCountryCode: demographics.countryCode,
      metadata: { internalSurveyId: surveyId, rewardP, rewardXp, completenessPct, qualityScore, isOnboarding },
    });
    await creditInternalSurveyReferral(platformId, userId, rewardP, `int_survey_${userId}_${surveyId}`);
    if (!isOnboarding && String(surveyRow.scope) !== 'user') {
      await checkAndEmitCleanSurveyMilestone({
        platformId,
        userId,
        source: 'internal_survey',
      });
    }
    if (!isOnboarding) {
      const isComm = String(surveyRow.scope) === 'user' || Boolean(surveyRow.is_community);
      try {
        await recordGroupDropSurveyContribution({
          platformId,
          userId,
          sourceType: 'internal',
          sourceRefId: completionId,
          outcome: 'completed',
          isCommunity: isComm,
        });
      } catch (err) {
        console.warn('[groupDrops] internal survey contribution error:', err instanceof Error ? err.message : err);
      }
      try {
        await syncUserBadges(platformId, userId);
      } catch (err) {
        console.warn('[publicProfiles] badge sync error:', err instanceof Error ? err.message : err);
      }
    }
  }

  let finalCompleteness = Number(userRow.profile_completeness_pct ?? 0);
  if (isOnboarding) {
    const updatedUser = (await db
      .prepare(`SELECT profile_completeness_pct FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { profile_completeness_pct?: number } | undefined;
    finalCompleteness = Number(updatedUser?.profile_completeness_pct ?? finalCompleteness);
  }

  return {
    outcome: 'completed',
    creditedReward: tx.duplicate ? 0 : rewardP,
    creditedExp: tx.duplicate ? 0 : rewardXp,
    balance: tx.balanceAfter,
    xp: tx.xpAfter,
    level: tx.levelAfter,
    onboardingCompleted: isOnboarding ? true : undefined,
    profileCompletenessPct: isOnboarding ? finalCompleteness : undefined,
    message: isOnboarding
      ? `Welcome aboard! Research profile completed. +P${rewardP} and +${rewardXp} XP credited to your account.`
      : `Survey completed! +P${rewardP} and +${rewardXp} XP credited to your account.`,
  };
}
