import crypto from 'node:crypto';
import { db } from './db.ts';

export type AlphaFeedbackQuestionType =
  | 'short_text'
  | 'long_text'
  | 'single_choice'
  | 'multi_choice'
  | 'rating'
  | 'scale'
  | 'yes_no';

export interface AlphaFeedbackQuestion {
  id: string;
  label: string;
  description?: string;
  type: AlphaFeedbackQuestionType;
  required?: boolean;
  placeholder?: string;
  options?: string[];
  min?: number;
  max?: number;
  minLabel?: string;
  maxLabel?: string;
  maxLength?: number;
}

export interface AlphaFeedbackFormDefinition {
  enabled: boolean;
  title: string;
  subtitle: string;
  intro: string;
  submitLabel: string;
  thankYouTitle: string;
  thankYouMessage: string;
  questions: AlphaFeedbackQuestion[];
}

export type AlphaFeedbackAnswerValue = string | string[] | number | boolean | null;

/**
 * TEMPORARY ALPHA FEEDBACK FORM DEFINITION
 * Single source of truth for both the signed-in full-screen popup and the Admin viewer/export.
 * Populate `questions` below once ready — supported types:
 * - short_text, long_text
 * - single_choice, multi_choice (provide `options`)
 * - rating (default 1–5 stars), scale (custom `min`/`max` + optional `minLabel`/`maxLabel`)
 * - yes_no
 */
export const ALPHA_FEEDBACK_FORM: AlphaFeedbackFormDefinition = {
  enabled: true,
  title: 'Alpha Feedback',
  subtitle: 'One-Time Tester Survey',
  intro:
    'Thanks for helping test SocialSurveys during closed Alpha. This form can only be submitted once per account and your responses go directly to the team.',
  submitLabel: 'Submit Alpha Feedback',
  thankYouTitle: 'Feedback Received',
  thankYouMessage:
    'Thank you for sharing your thoughts during Alpha! Your one-time submission has been recorded.',
  questions: [],
};

export interface AlphaFeedbackSubmissionRow {
  id: string;
  platform_id: string;
  user_id: string;
  username: string;
  email: string;
  answers_json: string;
  questions_snapshot_json: string;
  app_version: string;
  created_at: string;
}

export interface AlphaFeedbackSubmissionRecord {
  id: string;
  platformId: string;
  userId: string;
  username: string;
  email: string;
  answers: Record<string, AlphaFeedbackAnswerValue>;
  questionsSnapshot: AlphaFeedbackQuestion[];
  appVersion: string;
  createdAt: string;
}

export class AlphaFeedbackError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getPublicAlphaFeedbackForm(): AlphaFeedbackFormDefinition {
  return {
    ...ALPHA_FEEDBACK_FORM,
    questions: ALPHA_FEEDBACK_FORM.questions.map((q) => ({
      ...q,
      ...(q.options ? { options: [...q.options] } : {}),
    })),
  };
}

export async function getUserAlphaFeedbackStatus(platformId: string, userId: string): Promise<{
  form: AlphaFeedbackFormDefinition;
  submitted: boolean;
  submittedAt: string | null;
}> {
  const row = (await db
    .prepare(
      `SELECT created_at FROM alpha_feedback_submissions WHERE platform_id = ? AND user_id = ?`
    )
    .get(platformId, userId)) as { created_at: string } | undefined;

  return {
    form: getPublicAlphaFeedbackForm(),
    submitted: Boolean(row),
    submittedAt: row?.created_at ?? null,
  };
}

function normalizeAnswer(
  question: AlphaFeedbackQuestion,
  raw: unknown
): { value: AlphaFeedbackAnswerValue; error?: string } {
  const required = Boolean(question.required);

  if (question.type === 'short_text' || question.type === 'long_text') {
    const str = typeof raw === 'string' ? raw.trim() : '';
    const maxLen = question.maxLength ?? (question.type === 'short_text' ? 240 : 2000);
    if (!str) {
      return required
        ? { value: null, error: `"${question.label}" is required.` }
        : { value: null };
    }
    if (str.length > maxLen) {
      return {
        value: null,
        error: `"${question.label}" must be ${maxLen} characters or fewer.`,
      };
    }
    return { value: str };
  }

  if (question.type === 'single_choice') {
    const str = typeof raw === 'string' ? raw.trim() : '';
    if (!str) {
      return required
        ? { value: null, error: `Please select an option for "${question.label}".` }
        : { value: null };
    }
    const allowed = question.options ?? [];
    if (allowed.length > 0 && !allowed.includes(str)) {
      return { value: null, error: `Invalid option selected for "${question.label}".` };
    }
    return { value: str };
  }

  if (question.type === 'multi_choice') {
    const arr = Array.isArray(raw)
      ? Array.from(new Set(raw.map((v) => String(v ?? '').trim()).filter(Boolean)))
      : [];
    if (arr.length === 0) {
      return required
        ? { value: null, error: `Please select at least one option for "${question.label}".` }
        : { value: [] };
    }
    const allowed = question.options ?? [];
    if (allowed.length > 0 && arr.some((item) => !allowed.includes(item))) {
      return { value: null, error: `Invalid option selected for "${question.label}".` };
    }
    return { value: arr };
  }

  if (question.type === 'rating' || question.type === 'scale') {
    const min = question.min ?? (question.type === 'rating' ? 1 : 0);
    const max = question.max ?? (question.type === 'rating' ? 5 : 10);
    if (raw === null || raw === undefined || raw === '') {
      return required
        ? { value: null, error: `Please choose a value for "${question.label}".` }
        : { value: null };
    }
    const num = Number(raw);
    if (!Number.isInteger(num) || num < min || num > max) {
      return {
        value: null,
        error: `"${question.label}" must be a whole number between ${min} and ${max}.`,
      };
    }
    return { value: num };
  }

  if (question.type === 'yes_no') {
    if (raw === null || raw === undefined || raw === '') {
      return required
        ? { value: null, error: `Please answer Yes or No for "${question.label}".` }
        : { value: null };
    }
    if (raw === true || raw === 'yes' || raw === 'Yes') return { value: true };
    if (raw === false || raw === 'no' || raw === 'No') return { value: false };
    return { value: null, error: `Please answer Yes or No for "${question.label}".` };
  }

  return { value: null };
}

export async function submitAlphaFeedback(params: {
  platformId: string;
  userId: string;
  answers: Record<string, unknown>;
  appVersion?: string;
}): Promise<{ id: string; submittedAt: string }> {
  const { platformId, userId, answers, appVersion } = params;

  if (!ALPHA_FEEDBACK_FORM.enabled) {
    throw new AlphaFeedbackError(403, 'ALPHA_FEEDBACK_CLOSED', 'Alpha feedback is currently closed.');
  }

  if (ALPHA_FEEDBACK_FORM.questions.length === 0) {
    throw new AlphaFeedbackError(
      400,
      'ALPHA_FEEDBACK_NOT_READY',
      'Alpha feedback questions have not been published yet.'
    );
  }

  const existing = (await db
    .prepare(`SELECT id FROM alpha_feedback_submissions WHERE platform_id = ? AND user_id = ?`)
    .get(platformId, userId)) as { id: string } | undefined;

  if (existing) {
    throw new AlphaFeedbackError(
      409,
      'ALREADY_SUBMITTED',
      'You have already submitted your one-time alpha feedback.'
    );
  }

  const normalizedAnswers: Record<string, AlphaFeedbackAnswerValue> = {};
  for (const question of ALPHA_FEEDBACK_FORM.questions) {
    const result = normalizeAnswer(question, answers[question.id]);
    if (result.error) {
      throw new AlphaFeedbackError(400, 'INVALID_FEEDBACK_ANSWER', result.error);
    }
    normalizedAnswers[question.id] = result.value;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const cleanVersion = typeof appVersion === 'string' ? appVersion.trim().slice(0, 40) : '';

  try {
    await db
      .prepare(
        `
        INSERT INTO alpha_feedback_submissions (
          id, platform_id, user_id, answers_json, questions_snapshot_json, app_version, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(
        id,
        platformId,
        userId,
        JSON.stringify(normalizedAnswers),
        JSON.stringify(ALPHA_FEEDBACK_FORM.questions),
        cleanVersion,
        now
      );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/unique|duplicate/i.test(msg)) {
      throw new AlphaFeedbackError(
        409,
        'ALREADY_SUBMITTED',
        'You have already submitted your one-time alpha feedback.'
      );
    }
    throw err;
  }

  return { id, submittedAt: now };
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function listAdminAlphaFeedback(platformId: string): Promise<{
  form: AlphaFeedbackFormDefinition;
  submissions: AlphaFeedbackSubmissionRecord[];
  total: number;
}> {
  const rows = (await db
    .prepare(
      `
      SELECT s.id, s.platform_id, s.user_id, s.answers_json, s.questions_snapshot_json, s.app_version, s.created_at,
             COALESCE(u.username, 'deleted_user') AS username,
             COALESCE(u.email, '') AS email
      FROM alpha_feedback_submissions s
      LEFT JOIN platform_users u ON u.platform_id = s.platform_id AND u.id = s.user_id
      WHERE s.platform_id = ?
      ORDER BY s.created_at DESC
    `
    )
    .all(platformId)) as AlphaFeedbackSubmissionRow[];

  const submissions: AlphaFeedbackSubmissionRecord[] = rows.map((row) => ({
    id: row.id,
    platformId: row.platform_id,
    userId: row.user_id,
    username: row.username,
    email: row.email,
    answers: safeParseJson<Record<string, AlphaFeedbackAnswerValue>>(row.answers_json, {}),
    questionsSnapshot: safeParseJson<AlphaFeedbackQuestion[]>(row.questions_snapshot_json, []),
    appVersion: row.app_version || '',
    createdAt: row.created_at,
  }));

  return {
    form: getPublicAlphaFeedbackForm(),
    submissions,
    total: submissions.length,
  };
}

export async function deleteAdminAlphaFeedback(
  platformId: string,
  submissionId: string
): Promise<boolean> {
  const res = await db
    .prepare(`DELETE FROM alpha_feedback_submissions WHERE platform_id = ? AND id = ?`)
    .run(platformId, submissionId);
  return Number(res.changes ?? 0) > 0;
}
