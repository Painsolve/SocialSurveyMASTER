import crypto from 'node:crypto';
import type { Request } from 'express';
import { db } from './db.ts';
import { extractClientTelemetry, type ClientTelemetry } from './security.ts';
import type {
  ClusterFreezeMode,
  FraudPolicyConfig,
  FraudReviewStatus,
  FraudSignalSeverity,
  FraudSignalSource,
  RiskStatus,
  SecurityEventType,
} from './types.ts';

export const DEFAULT_FRAUD_POLICY: FraudPolicyConfig = {
  clusterFreezeMode: 'device_only',
  freezeOnReferralOverlap: true,
  profileSimilarityEnabled: true,
  autoBlockScoreThreshold: 80,
};

export async function getFraudPolicy(platformId: string): Promise<FraudPolicyConfig> {
  const row = (await db
    .prepare(`SELECT value, updated_by, updated_at FROM platform_configs WHERE platform_id = ? AND key = 'fraud_policy'`)
    .get(platformId)) as { value: string; updated_by: string | null; updated_at: string | null } | undefined;

  if (!row) return { ...DEFAULT_FRAUD_POLICY };
  try {
    const parsed = JSON.parse(row.value) as Partial<FraudPolicyConfig>;
    const mode: ClusterFreezeMode =
      parsed.clusterFreezeMode === 'off' ||
      parsed.clusterFreezeMode === 'device_only' ||
      parsed.clusterFreezeMode === 'ip_and_device'
        ? parsed.clusterFreezeMode
        : DEFAULT_FRAUD_POLICY.clusterFreezeMode;
    const threshold = Number(parsed.autoBlockScoreThreshold);
    return {
      clusterFreezeMode: mode,
      freezeOnReferralOverlap:
        typeof parsed.freezeOnReferralOverlap === 'boolean'
          ? parsed.freezeOnReferralOverlap
          : DEFAULT_FRAUD_POLICY.freezeOnReferralOverlap,
      profileSimilarityEnabled:
        typeof parsed.profileSimilarityEnabled === 'boolean'
          ? parsed.profileSimilarityEnabled
          : DEFAULT_FRAUD_POLICY.profileSimilarityEnabled,
      autoBlockScoreThreshold:
        Number.isFinite(threshold) && threshold >= 30 && threshold <= 100
          ? Math.round(threshold)
          : DEFAULT_FRAUD_POLICY.autoBlockScoreThreshold,
      updatedBy: row.updated_by ?? undefined,
      updatedAt: row.updated_at ?? undefined,
    };
  } catch {
    return { ...DEFAULT_FRAUD_POLICY };
  }
}

export async function updateFraudPolicy(
  platformId: string,
  patch: Partial<FraudPolicyConfig>,
  staffId: string
): Promise<FraudPolicyConfig> {
  const current = await getFraudPolicy(platformId);
  const mode: ClusterFreezeMode =
    patch.clusterFreezeMode === 'off' ||
    patch.clusterFreezeMode === 'device_only' ||
    patch.clusterFreezeMode === 'ip_and_device'
      ? patch.clusterFreezeMode
      : current.clusterFreezeMode;
  const threshold = Number(patch.autoBlockScoreThreshold);
  const next: FraudPolicyConfig = {
    clusterFreezeMode: mode,
    freezeOnReferralOverlap:
      typeof patch.freezeOnReferralOverlap === 'boolean'
        ? patch.freezeOnReferralOverlap
        : current.freezeOnReferralOverlap,
    profileSimilarityEnabled:
      typeof patch.profileSimilarityEnabled === 'boolean'
        ? patch.profileSimilarityEnabled
        : current.profileSimilarityEnabled,
    autoBlockScoreThreshold:
      Number.isFinite(threshold) && threshold >= 30 && threshold <= 100
        ? Math.round(threshold)
        : current.autoBlockScoreThreshold,
  };
  const now = new Date().toISOString();
  await db
    .prepare(`
      INSERT INTO platform_configs (platform_id, key, value, updated_by, updated_at)
      VALUES (?, 'fraud_policy', ?, ?, ?)
      ON CONFLICT(platform_id, key) DO UPDATE SET
        value = excluded.value,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `)
    .run(platformId, JSON.stringify(next), staffId, now);
  return { ...next, updatedBy: staffId, updatedAt: now };
}

export function sortUserPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export async function isPairWhitelisted(platformId: string, userIdA: string, userIdB: string): Promise<boolean> {
  if (!userIdA || !userIdB || userIdA === userIdB) return false;
  const [a, b] = sortUserPair(userIdA, userIdB);
  const row = await db
    .prepare(`SELECT 1 AS ok FROM fraud_whitelist WHERE platform_id = ? AND user_a_id = ? AND user_b_id = ? LIMIT 1`)
    .get(platformId, a, b);
  return Boolean(row);
}

export async function getWhitelistedPeerIds(platformId: string, userId: string): Promise<Set<string>> {
  const rows = (await db
    .prepare(`
      SELECT user_a_id, user_b_id FROM fraud_whitelist
      WHERE platform_id = ? AND (user_a_id = ? OR user_b_id = ?)
    `)
    .all(platformId, userId, userId)) as Array<{ user_a_id: string; user_b_id: string }>;
  const out = new Set<string>();
  for (const r of rows) {
    out.add(r.user_a_id === userId ? r.user_b_id : r.user_a_id);
  }
  return out;
}

export async function whitelistClusterPairs(
  platformId: string,
  userIds: string[],
  staffId: string,
  reason = ''
): Promise<number> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  const now = new Date().toISOString();
  let inserted = 0;
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      const [a, b] = sortUserPair(unique[i], unique[j]);
      await db
        .prepare(`
          INSERT INTO fraud_whitelist (id, platform_id, user_a_id, user_b_id, reason, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(platform_id, user_a_id, user_b_id) DO UPDATE SET
            reason = excluded.reason,
            created_by = excluded.created_by
        `)
        .run(crypto.randomUUID(), platformId, a, b, reason, staffId, now);
      inserted += 1;
    }
  }
  return inserted;
}

export async function removeWhitelistPairs(platformId: string, userIds: string[]): Promise<number> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  let removed = 0;
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      const [a, b] = sortUserPair(unique[i], unique[j]);
      const res = await db
        .prepare(`DELETE FROM fraud_whitelist WHERE platform_id = ? AND user_a_id = ? AND user_b_id = ?`)
        .run(platformId, a, b);
      removed += Number((res as { changes?: number }).changes ?? 0);
    }
  }
  return removed;
}

export interface NormalizedFraudDemographics {
  countryCode: string;
  postalPrefix: string;
  birthYear: number | null;
  age: number | null;
  gender: string;
  language: string;
  educationLevel: string;
  employmentStatus: string;
  industry: string;
  householdIncomeBand: string;
  householdSize: number | null;
  hasChildren: boolean | null;
}

export function normalizeDemographicsForFraud(raw: unknown): NormalizedFraudDemographics {
  let obj: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw || '{}') as Record<string, unknown>;
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }
  const cleanStr = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const birthYearNum = Number(obj.birthYear);
  const currentYear = new Date().getFullYear();
  const birthYear =
    Number.isFinite(birthYearNum) && birthYearNum >= 1900 && birthYearNum <= currentYear
      ? Math.round(birthYearNum)
      : null;
  const hhNum = Number(obj.householdSize);
  const householdSize = Number.isFinite(hhNum) && hhNum > 0 && hhNum <= 30 ? Math.round(hhNum) : null;
  const hasChildren =
    typeof obj.hasChildren === 'boolean' ? obj.hasChildren : null;
  return {
    countryCode: cleanStr(obj.countryCode),
    postalPrefix: cleanStr(obj.postalPrefix).toUpperCase().replace(/\s+/g, ' '),
    birthYear,
    age: birthYear ? currentYear - birthYear : null,
    gender: cleanStr(obj.gender),
    language: cleanStr(obj.language),
    educationLevel: cleanStr(obj.educationLevel),
    employmentStatus: cleanStr(obj.employmentStatus),
    industry: cleanStr(obj.industry),
    householdIncomeBand: cleanStr(obj.householdIncomeBand) || cleanStr(obj.income),
    householdSize,
    hasChildren,
  };
}

export interface DemographicMatchResult {
  matchedFields: string[];
  totalCompared: number;
  matchScore: number;
  matchPct: number;
  strongMatch: boolean;
  exactIdentityTuple: boolean;
}

export function computeDemographicMatch(
  a: NormalizedFraudDemographics,
  b: NormalizedFraudDemographics
): DemographicMatchResult {
  const matchedFields: string[] = [];
  let maxWeight = 0;
  let score = 0;

  const cmpStr = (field: string, va: string, vb: string, weight: number) => {
    if (!va || !vb) return;
    maxWeight += weight;
    if (va.toLowerCase() === vb.toLowerCase()) {
      matchedFields.push(field);
      score += weight;
    }
  };

  let birthYearExact = false;
  if (a.birthYear !== null && b.birthYear !== null) {
    maxWeight += 2;
    if (a.birthYear === b.birthYear) {
      matchedFields.push('birthYear');
      score += 2;
      birthYearExact = true;
    } else if (Math.abs(a.birthYear - b.birthYear) <= 1) {
      matchedFields.push('birthYear_close');
      score += 1;
    }
  }

  let postalExact = false;
  if (a.postalPrefix && b.postalPrefix) {
    maxWeight += 3;
    if (a.postalPrefix.toUpperCase() === b.postalPrefix.toUpperCase()) {
      matchedFields.push('postalPrefix');
      score += 3;
      postalExact = true;
    }
  }

  let genderExact = false;
  if (a.gender && b.gender) {
    maxWeight += 1;
    if (a.gender.toLowerCase() === b.gender.toLowerCase()) {
      matchedFields.push('gender');
      score += 1;
      genderExact = true;
    }
  }

  cmpStr('countryCode', a.countryCode, b.countryCode, 0.5);
  cmpStr('educationLevel', a.educationLevel, b.educationLevel, 1);
  cmpStr('employmentStatus', a.employmentStatus, b.employmentStatus, 1);
  cmpStr('householdIncomeBand', a.householdIncomeBand, b.householdIncomeBand, 1.5);
  cmpStr('industry', a.industry, b.industry, 1);
  cmpStr('language', a.language, b.language, 0.5);

  if (a.householdSize !== null && b.householdSize !== null) {
    maxWeight += 1;
    if (a.householdSize === b.householdSize) {
      matchedFields.push('householdSize');
      score += 1;
    }
  }
  if (a.hasChildren !== null && b.hasChildren !== null) {
    maxWeight += 1;
    if (a.hasChildren === b.hasChildren) {
      matchedFields.push('hasChildren');
      score += 1;
    }
  }

  const totalCompared = maxWeight > 0 ? Math.round(maxWeight * 10) / 10 : 0;
  const matchPct = maxWeight > 0 ? Math.round((score / maxWeight) * 100) : 0;
  const exactIdentityTuple = birthYearExact && genderExact && postalExact;
  const strongMatch =
    exactIdentityTuple || (matchedFields.length >= 4 && matchPct >= 65 && (birthYearExact || postalExact));

  return {
    matchedFields,
    totalCompared,
    matchScore: Math.round(score * 10) / 10,
    matchPct,
    strongMatch,
    exactIdentityTuple,
  };
}

export async function upsertFraudCase(params: {
  platformId: string;
  userId: string;
  reviewStatus: FraudReviewStatus;
  clusterKey?: string;
  triggerReason?: string;
  reviewNote?: string;
  reviewedBy?: string | null;
  reviewedByType?: '' | 'staff' | 'ai';
  onlyIfNotConfirmed?: boolean;
}) {
  const {
    platformId,
    userId,
    reviewStatus,
    clusterKey = '',
    triggerReason = '',
    reviewNote,
    reviewedBy,
    reviewedByType = '',
    onlyIfNotConfirmed = false,
  } = params;
  const now = new Date().toISOString();

  if (onlyIfNotConfirmed) {
    const existing = (await db
      .prepare(`SELECT review_status FROM fraud_cases WHERE platform_id = ? AND user_id = ?`)
      .get(platformId, userId)) as { review_status: string } | undefined;
    if (existing?.review_status === 'confirmed_blocked') {
      return;
    }
  }

  await db
    .prepare(`
      INSERT INTO fraud_cases (
        platform_id, user_id, review_status, cluster_key, trigger_reason,
        review_note, reviewed_by, reviewed_by_type, reviewed_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(platform_id, user_id) DO UPDATE SET
        review_status = excluded.review_status,
        cluster_key = CASE WHEN excluded.cluster_key != '' THEN excluded.cluster_key ELSE fraud_cases.cluster_key END,
        trigger_reason = CASE WHEN excluded.trigger_reason != '' THEN excluded.trigger_reason ELSE fraud_cases.trigger_reason END,
        review_note = CASE WHEN excluded.review_note != '' THEN excluded.review_note ELSE fraud_cases.review_note END,
        reviewed_by = COALESCE(excluded.reviewed_by, fraud_cases.reviewed_by),
        reviewed_by_type = CASE WHEN excluded.reviewed_by_type != '' THEN excluded.reviewed_by_type ELSE fraud_cases.reviewed_by_type END,
        reviewed_at = CASE WHEN excluded.reviewed_at IS NOT NULL THEN excluded.reviewed_at ELSE fraud_cases.reviewed_at END,
        updated_at = excluded.updated_at
    `)
    .run(
      platformId,
      userId,
      reviewStatus,
      clusterKey,
      triggerReason,
      reviewNote ?? '',
      reviewedBy ?? null,
      reviewedByType,
      reviewedBy ? now : null,
      now
    );
}

export async function freezeUserPendingReview(params: {
  platformId: string;
  userId: string;
  triggerReason: string;
  clusterKey?: string;
}) {
  const { platformId, userId, triggerReason, clusterKey = '' } = params;
  const existing = (await db
    .prepare(`SELECT manual_override_reason FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
    .get(platformId, userId)) as { manual_override_reason: string } | undefined;
  const { statusOverride, payoutOverride } = parseManualOverrides(existing?.manual_override_reason);

  // Respect explicit staff approval / watchlist / block decisions
  if (statusOverride === 'manual:unblocked' || statusOverride === 'manual:watchlist') {
    return false;
  }

  const now = new Date().toISOString();
  const nextOverride = formatManualOverrides('manual:blocked', payoutOverride);

  // Ensure profile row exists first
  await recomputeUserRiskProfile(platformId, userId);

  await db
    .prepare(`
      UPDATE user_risk_profiles
      SET risk_status = 'blocked', payout_hold = 1, manual_override_reason = ?, last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `)
    .run(nextOverride, now, platformId, userId);
  await db
    .prepare(`UPDATE platform_users SET status = 'suspended' WHERE platform_id = ? AND id = ? AND status = 'active'`)
    .run(platformId, userId);
  await db
    .prepare(`UPDATE user_sessions SET revoked_at = ? WHERE platform_id = ? AND user_id = ? AND revoked_at IS NULL`)
    .run(now, platformId, userId);

  await upsertFraudCase({
    platformId,
    userId,
    reviewStatus: 'pending_review',
    clusterKey,
    triggerReason,
    onlyIfNotConfirmed: true,
  });
  return true;
}

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'tempmail.com',
  '10minutemail.com',
  'yopmail.com',
  'trashmail.com',
  'sharklasers.com',
  'dispostable.com',
  'getnada.com',
  'throwawaymail.com',
]);

const CLUSTER_DEDUPE_MINUTES = 60 * 24 * 365;
const STATUS_OVERRIDES = new Set(['manual:blocked', 'manual:watchlist', 'manual:unblocked']);
const PAYOUT_OVERRIDES = new Set(['manual:hold_payouts', 'manual:release_payouts']);

function parseManualOverrides(raw?: string | null): { statusOverride: string; payoutOverride: string } {
  const parts = String(raw ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  let statusOverride = '';
  let payoutOverride = '';
  for (const part of parts) {
    if (STATUS_OVERRIDES.has(part)) statusOverride = part;
    if (PAYOUT_OVERRIDES.has(part)) payoutOverride = part;
  }
  return { statusOverride, payoutOverride };
}

function formatManualOverrides(statusOverride: string, payoutOverride: string): string {
  return [statusOverride, payoutOverride].filter(Boolean).join(',');
}

function isLoopbackIp(ip: string): boolean {
  const clean = ip.trim();
  return !clean || clean === '127.0.0.1' || clean === '::1' || clean.startsWith('127.');
}

function isTimezoneMismatch(countryCode: string, timezone: string): boolean {
  if (!countryCode || !timezone) return false;
  const cc = countryCode.toUpperCase();
  const tz = timezone.trim();
  if (cc === 'GB' && tz.startsWith('America/')) return true;
  if ((cc === 'US' || cc === 'CA') && (tz.startsWith('Europe/') || tz.startsWith('Asia/'))) return true;
  if (cc === 'AU' && tz.startsWith('America/')) return true;
  return false;
}

export async function addFraudSignal(params: {
  platformId: string;
  userId: string;
  source: FraudSignalSource;
  signalCode: string;
  severity: FraudSignalSeverity;
  scoreDelta: number;
  details?: Record<string, unknown>;
  dedupeWindowMinutes?: number;
}): Promise<boolean> {
  const {
    platformId,
    userId,
    source,
    signalCode,
    severity,
    scoreDelta,
    details = {},
    dedupeWindowMinutes = 60,
  } = params;

  const sinceIso = new Date(Date.now() - dedupeWindowMinutes * 60_000).toISOString();
  const recentSame = (await db
    .prepare(`
      SELECT id FROM fraud_signals
      WHERE platform_id = ? AND user_id = ? AND signal_code = ? AND resolved_at IS NULL AND created_at >= ?
      LIMIT 1
    `)
    .get(platformId, userId, signalCode, sinceIso)) as { id: string } | undefined;

  if (recentSame) {
    return false;
  }

  await db.prepare(`
    INSERT INTO fraud_signals (
      id, platform_id, user_id, source, signal_code, severity, score_delta, details, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    platformId,
    userId,
    source,
    signalCode,
    severity,
    scoreDelta,
    JSON.stringify(details),
    new Date().toISOString()
  );
  return true;
}

export async function recomputeUserRiskProfile(
  platformId: string,
  userId: string,
  telemetry?: ClientTelemetry
): Promise<{
  riskScore: number;
  riskStatus: RiskStatus;
  payoutHold: boolean;
  flags: string[];
}> {
  const existing = (await db
    .prepare(`SELECT * FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
    .get(platformId, userId)) as
    | {
        signup_ip_hash: string;
        last_ip_hash: string;
        last_ip_subnet: string;
        last_device_hash: string;
        last_country: string;
        last_timezone: string;
        risk_status: RiskStatus;
        payout_hold: number;
        manual_override_reason: string;
      }
    | undefined;

  const activeSignals = (await db
    .prepare(`
      SELECT signal_code, score_delta
      FROM fraud_signals
      WHERE platform_id = ? AND user_id = ? AND resolved_at IS NULL
    `)
    .all(platformId, userId)) as Array<{ signal_code: string; score_delta: number }>;

  const rawScore = activeSignals.reduce((sum, s) => sum + Number(s.score_delta ?? 0), 0);
  const riskScore = Math.max(0, Math.min(100, rawScore));
  const flags = Array.from(new Set(activeSignals.map((s) => s.signal_code)));

  const policy = await getFraudPolicy(platformId);
  const { statusOverride, payoutOverride } = parseManualOverrides(existing?.manual_override_reason);

  let riskStatus: RiskStatus = 'clear';
  if (statusOverride === 'manual:blocked') {
    riskStatus = 'blocked';
  } else if (statusOverride === 'manual:watchlist') {
    riskStatus = 'watchlist';
  } else if (statusOverride === 'manual:unblocked') {
    if (riskScore >= 55) {
      riskStatus = 'high_risk';
    } else if (riskScore >= 25) {
      riskStatus = 'watchlist';
    }
  } else if (riskScore >= policy.autoBlockScoreThreshold) {
    riskStatus = 'blocked';
  } else if (riskScore >= 55) {
    riskStatus = 'high_risk';
  } else if (riskScore >= 25) {
    riskStatus = 'watchlist';
  }

  const autoHold =
    riskScore >= 55 ||
    flags.includes('shared_ip_referral') ||
    flags.includes('shared_device_referral') ||
    flags.includes('multi_account_device');

  const payoutHold = payoutOverride === 'manual:release_payouts'
    ? false
    : payoutOverride === 'manual:hold_payouts'
      ? true
      : autoHold;

  const now = new Date().toISOString();
  const signupIpHash = existing?.signup_ip_hash || telemetry?.ipHash || '';
  const lastIpHash = telemetry?.ipHash || existing?.last_ip_hash || '';
  const lastIpSubnet = telemetry?.ipSubnet || existing?.last_ip_subnet || '';
  const lastDeviceHash = telemetry?.deviceHash || existing?.last_device_hash || '';
  const lastCountry = telemetry?.countryCode || existing?.last_country || '';
  const lastTimezone = telemetry?.timezone || existing?.last_timezone || '';
  const manualOverrideReason = formatManualOverrides(statusOverride, payoutOverride);

  await db.prepare(`
    INSERT INTO user_risk_profiles (
      platform_id, user_id, signup_ip_hash, last_ip_hash, last_ip_subnet,
      last_device_hash, last_country, last_timezone, risk_score, risk_status,
      flags, payout_hold, manual_override_reason, last_evaluated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform_id, user_id) DO UPDATE SET
      last_ip_hash = excluded.last_ip_hash,
      last_ip_subnet = excluded.last_ip_subnet,
      last_device_hash = excluded.last_device_hash,
      last_country = excluded.last_country,
      last_timezone = excluded.last_timezone,
      risk_score = excluded.risk_score,
      risk_status = excluded.risk_status,
      flags = excluded.flags,
      payout_hold = excluded.payout_hold,
      last_evaluated_at = excluded.last_evaluated_at
  `).run(
    platformId,
    userId,
    signupIpHash,
    lastIpHash,
    lastIpSubnet,
    lastDeviceHash,
    lastCountry,
    lastTimezone,
    riskScore,
    riskStatus,
    JSON.stringify(flags),
    payoutHold ? 1 : 0,
    manualOverrideReason,
    now
  );

  if (riskStatus === 'blocked') {
    await db
      .prepare(`UPDATE platform_users SET status = 'suspended' WHERE platform_id = ? AND id = ? AND status = 'active'`)
      .run(platformId, userId);
    await db
      .prepare(`
        UPDATE user_sessions
        SET revoked_at = ?
        WHERE platform_id = ? AND user_id = ? AND revoked_at IS NULL
      `)
      .run(now, platformId, userId);
    await upsertFraudCase({
      platformId,
      userId,
      reviewStatus: 'pending_review',
      triggerReason: flags.join(', ') || `Risk score ${riskScore}`,
      onlyIfNotConfirmed: true,
    });
  }

  return { riskScore, riskStatus, payoutHold, flags };
}

export async function checkReferralOverlap(
  platformId: string,
  refereeId: string,
  referrerId: string,
  telemetry?: ClientTelemetry
): Promise<{ hasOverlap: boolean; reason?: string; refereeRiskStatus?: RiskStatus; referrerRiskStatus?: RiskStatus }> {
  if (await isPairWhitelisted(platformId, refereeId, referrerId)) {
    return { hasOverlap: false };
  }

  const policy = await getFraudPolicy(platformId);

  const refIpRow = telemetry?.ipHash
    ? ((await db
        .prepare(`
          SELECT 1 AS matched FROM user_security_events
          WHERE platform_id = ? AND user_id = ? AND ip_hash = ?
          LIMIT 1
        `)
        .get(platformId, referrerId, telemetry.ipHash)) as { matched: number } | undefined)
    : undefined;

  const refDeviceRow = telemetry?.deviceHash
    ? ((await db
        .prepare(`
          SELECT 1 AS matched FROM user_security_events
          WHERE platform_id = ? AND user_id = ? AND device_hash = ?
          LIMIT 1
        `)
        .get(platformId, referrerId, telemetry.deviceHash)) as { matched: number } | undefined)
    : undefined;

  // Also check stored risk profile overlap if telemetry wasn't passed (e.g. during postback/survey credit)
  let sharedStoredIp = false;
  let sharedStoredDevice = false;
  if (!telemetry) {
    const refereeRisk = (await db
      .prepare(`SELECT signup_ip_hash, last_ip_hash, last_device_hash FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
      .get(platformId, refereeId)) as { signup_ip_hash: string; last_ip_hash: string; last_device_hash: string } | undefined;
    const referrerRisk = (await db
      .prepare(`SELECT signup_ip_hash, last_ip_hash, last_device_hash FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
      .get(platformId, referrerId)) as { signup_ip_hash: string; last_ip_hash: string; last_device_hash: string } | undefined;

    if (refereeRisk && referrerRisk) {
      const refereeIp = refereeRisk.signup_ip_hash || refereeRisk.last_ip_hash;
      const referrerIp = referrerRisk.last_ip_hash || referrerRisk.signup_ip_hash;
      if (refereeIp && referrerIp && refereeIp === referrerIp) {
        sharedStoredIp = true;
      }
      if (refereeRisk.last_device_hash && referrerRisk.last_device_hash && refereeRisk.last_device_hash === referrerRisk.last_device_hash) {
        sharedStoredDevice = true;
      }
    }
  }

  if (refDeviceRow || sharedStoredDevice) {
    await addFraudSignal({
      platformId,
      userId: refereeId,
      source: 'referral',
      signalCode: 'shared_device_referral',
      severity: 'high',
      scoreDelta: 35,
      details: { referrerId },
    });
    await addFraudSignal({
      platformId,
      userId: referrerId,
      source: 'referral',
      signalCode: 'shared_device_referral',
      severity: 'high',
      scoreDelta: 30,
      details: { refereeId },
    });
    if (policy.freezeOnReferralOverlap) {
      await freezeUserPendingReview({
        platformId,
        userId: refereeId,
        triggerReason: 'shared_device_referral',
        clusterKey: sortUserPair(refereeId, referrerId).join(':'),
      });
      await freezeUserPendingReview({
        platformId,
        userId: referrerId,
        triggerReason: 'shared_device_referral',
        clusterKey: sortUserPair(refereeId, referrerId).join(':'),
      });
    }
    const refereeProfile = await recomputeUserRiskProfile(platformId, refereeId, telemetry);
    const referrerProfile = await recomputeUserRiskProfile(platformId, referrerId);
    return {
      hasOverlap: true,
      reason: 'shared_device_referral',
      refereeRiskStatus: refereeProfile.riskStatus,
      referrerRiskStatus: referrerProfile.riskStatus,
    };
  }

  if (refIpRow || sharedStoredIp) {
    await addFraudSignal({
      platformId,
      userId: refereeId,
      source: 'referral',
      signalCode: 'shared_ip_referral',
      severity: 'medium',
      scoreDelta: 25,
      details: { referrerId },
    });
    await addFraudSignal({
      platformId,
      userId: referrerId,
      source: 'referral',
      signalCode: 'shared_ip_referral',
      severity: 'medium',
      scoreDelta: 20,
      details: { refereeId },
    });
    if (policy.freezeOnReferralOverlap) {
      await freezeUserPendingReview({
        platformId,
        userId: refereeId,
        triggerReason: 'shared_ip_referral',
        clusterKey: sortUserPair(refereeId, referrerId).join(':'),
      });
      await freezeUserPendingReview({
        platformId,
        userId: referrerId,
        triggerReason: 'shared_ip_referral',
        clusterKey: sortUserPair(refereeId, referrerId).join(':'),
      });
    }
    const refereeProfile = await recomputeUserRiskProfile(platformId, refereeId, telemetry);
    const referrerProfile = await recomputeUserRiskProfile(platformId, referrerId);
    return {
      hasOverlap: true,
      reason: 'shared_ip_referral',
      refereeRiskStatus: refereeProfile.riskStatus,
      referrerRiskStatus: referrerProfile.riskStatus,
    };
  }

  return { hasOverlap: false };
}

export async function recordSecurityEventAndEvaluateRisk(params: {
  req: Request;
  platformId: string;
  userId?: string | null;
  eventType: SecurityEventType;
  emailUsed?: string;
  profileCountryCode?: string;
  metadata?: Record<string, unknown>;
}) {
  const { req, platformId, userId, eventType, emailUsed, profileCountryCode, metadata = {} } = params;
  const telemetry = extractClientTelemetry(req);
  const now = new Date().toISOString();

  let riskDelta = 0;

  if (userId) {
    const loopback = isLoopbackIp(telemetry.ipAddress);

    // 1. Disposable email check on registration
    if (eventType === 'register' && emailUsed) {
      const domain = emailUsed.split('@')[1]?.toLowerCase() ?? '';
      if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
        if (
          await addFraudSignal({
            platformId,
            userId,
            source: 'auth',
            signalCode: 'disposable_email',
            severity: 'high',
            scoreDelta: 35,
            details: { domain },
          })
        ) {
          riskDelta += 35;
        }
      }
    }

    const policy = await getFraudPolicy(platformId);
    const whitelistedPeers = await getWhitelistedPeerIds(platformId, userId);
    const peerUsersToRecompute = new Set<string>();
    const networkPeers = new Set<string>();
    const usersToFreeze = new Set<string>();
    let freezeTriggerReason = '';

    // 2. Shared device fingerprint across multiple accounts (symmetric across cluster, whitelist-aware)
    if (telemetry.deviceHash) {
      const rawDeviceUsers = (await db
        .prepare(`
          SELECT DISTINCT user_id FROM user_security_events
          WHERE platform_id = ? AND device_hash = ? AND user_id IS NOT NULL AND user_id != ?
          LIMIT 10
        `)
        .all(platformId, telemetry.deviceHash, userId)) as Array<{ user_id: string }>;
      const otherDeviceUsers = rawDeviceUsers.filter((u) => !whitelistedPeers.has(u.user_id));

      if (otherDeviceUsers.length > 0 && !loopback) {
        for (const other of otherDeviceUsers) networkPeers.add(other.user_id);
        if (
          await addFraudSignal({
            platformId,
            userId,
            source: 'auth',
            signalCode: 'multi_account_device',
            severity: 'high',
            scoreDelta: 30,
            details: { matchedAccounts: otherDeviceUsers.length },
            dedupeWindowMinutes: CLUSTER_DEDUPE_MINUTES,
          })
        ) {
          riskDelta += 30;
        }
        for (const other of otherDeviceUsers) {
          const added = await addFraudSignal({
            platformId,
            userId: other.user_id,
            source: 'auth',
            signalCode: 'multi_account_device',
            severity: 'high',
            scoreDelta: 30,
            details: { matchedAccounts: otherDeviceUsers.length, triggeredBy: userId },
            dedupeWindowMinutes: CLUSTER_DEDUPE_MINUTES,
          });
          if (added) {
            peerUsersToRecompute.add(other.user_id);
          }
        }
        if (policy.clusterFreezeMode === 'device_only' || policy.clusterFreezeMode === 'ip_and_device') {
          freezeTriggerReason = 'multi_account_device';
          usersToFreeze.add(userId);
          for (const other of otherDeviceUsers) usersToFreeze.add(other.user_id);
        }
      }
    }

    // 3. Shared IP clustering (skip strict penalty on local loopback dev preview; symmetric, whitelist-aware)
    if (telemetry.ipHash && !loopback) {
      const rawIpUsers = (await db
        .prepare(`
          SELECT DISTINCT user_id FROM user_security_events
          WHERE platform_id = ? AND ip_hash = ? AND user_id IS NOT NULL AND user_id != ?
          LIMIT 10
        `)
        .all(platformId, telemetry.ipHash, userId)) as Array<{ user_id: string }>;
      const otherIpUsers = rawIpUsers.filter((u) => !whitelistedPeers.has(u.user_id));

      for (const other of otherIpUsers) networkPeers.add(other.user_id);

      if (otherIpUsers.length >= 2) {
        if (
          await addFraudSignal({
            platformId,
            userId,
            source: 'auth',
            signalCode: 'multi_account_ip',
            severity: 'medium',
            scoreDelta: 25,
            details: { matchedAccounts: otherIpUsers.length },
            dedupeWindowMinutes: CLUSTER_DEDUPE_MINUTES,
          })
        ) {
          riskDelta += 25;
        }
        for (const other of otherIpUsers) {
          const added = await addFraudSignal({
            platformId,
            userId: other.user_id,
            source: 'auth',
            signalCode: 'multi_account_ip',
            severity: 'medium',
            scoreDelta: 25,
            details: { matchedAccounts: otherIpUsers.length, triggeredBy: userId },
            dedupeWindowMinutes: CLUSTER_DEDUPE_MINUTES,
          });
          if (added) {
            peerUsersToRecompute.add(other.user_id);
          }
        }
        if (policy.clusterFreezeMode === 'ip_and_device') {
          freezeTriggerReason = freezeTriggerReason || 'multi_account_ip';
          usersToFreeze.add(userId);
          for (const other of otherIpUsers) usersToFreeze.add(other.user_id);
        }
      }
    }

    // 3b. Demographic / Profile Similarity Check
    if (
      policy.profileSimilarityEnabled &&
      (eventType === 'register' || eventType === 'profile_update' || eventType === 'login_success')
    ) {
      const selfRow = (await db
        .prepare(`SELECT demographics FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as { demographics: string } | undefined;
      const selfDemo = normalizeDemographicsForFraud(selfRow?.demographics);
      const hasEnoughSelfDemo =
        Boolean(selfDemo.birthYear || selfDemo.postalPrefix || selfDemo.gender || selfDemo.householdIncomeBand);

      if (hasEnoughSelfDemo) {
        // First check network-linked peers (corroborating signal)
        const candidates = (await db
          .prepare(`
            SELECT id, demographics FROM platform_users
            WHERE platform_id = ? AND id != ?
            ORDER BY created_at DESC
            LIMIT 250
          `)
          .all(platformId, userId)) as Array<{ id: string; demographics: string }>;

        for (const cand of candidates) {
          if (whitelistedPeers.has(cand.id)) continue;
          const candDemo = normalizeDemographicsForFraud(cand.demographics);
          const match = computeDemographicMatch(selfDemo, candDemo);
          const isLinked = networkPeers.has(cand.id);
          const shouldFlag =
            (isLinked && match.matchedFields.length >= 3 && match.matchPct >= 50) ||
            (!isLinked && match.exactIdentityTuple);

          if (!shouldFlag) continue;

          const scoreDelta = match.exactIdentityTuple ? 25 : match.strongMatch ? 20 : 15;
          const severity: FraudSignalSeverity = match.strongMatch || match.exactIdentityTuple ? 'high' : 'medium';
          const details = {
            matchType: isLinked ? 'network+profile' : 'exact_profile',
            matchedUserId: cand.id,
            matchedFields: match.matchedFields,
            matchPct: match.matchPct,
          };

          // Use source 'auth' for schema CHECK compatibility with pre-existing DBs
          if (
            await addFraudSignal({
              platformId,
              userId,
              source: 'auth',
              signalCode: 'profile_similarity',
              severity,
              scoreDelta,
              details,
              dedupeWindowMinutes: CLUSTER_DEDUPE_MINUTES,
            })
          ) {
            riskDelta += scoreDelta;
          }
          const addedPeer = await addFraudSignal({
            platformId,
            userId: cand.id,
            source: 'auth',
            signalCode: 'profile_similarity',
            severity,
            scoreDelta,
            details: { ...details, matchedUserId: userId, triggeredBy: userId },
            dedupeWindowMinutes: CLUSTER_DEDUPE_MINUTES,
          });
          if (addedPeer) {
            peerUsersToRecompute.add(cand.id);
          }
          break; // flag once per user per evaluation (still records full comparison in Investigation Report)
        }
      }
    }

    for (const peerId of peerUsersToRecompute) {
      await recomputeUserRiskProfile(platformId, peerId);
    }

    if (usersToFreeze.size > 0) {
      const clusterKey = Array.from(usersToFreeze).sort().slice(0, 4).join(':');
      for (const freezeId of usersToFreeze) {
        await freezeUserPendingReview({
          platformId,
          userId: freezeId,
          triggerReason: freezeTriggerReason || 'cluster_freeze',
          clusterKey,
        });
      }
    }

    // 4. Geo / Timezone mismatch check
    const countryToCompare = profileCountryCode || telemetry.countryCode;
    if (isTimezoneMismatch(countryToCompare, telemetry.timezone)) {
      if (
        await addFraudSignal({
          platformId,
          userId,
          source: 'auth',
          signalCode: 'geo_mismatch',
          severity: 'low',
          scoreDelta: 15,
          details: { country: countryToCompare, timezone: telemetry.timezone },
          dedupeWindowMinutes: 1440,
        })
      ) {
        riskDelta += 15;
      }
    }

    // 5. Velocity checks (last 10 minutes)
    const tenMinsAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    const recentCount = Number(
      (
        (await db
          .prepare(`
            SELECT COUNT(*) AS count
            FROM user_security_events
            WHERE platform_id = ? AND user_id = ? AND event_type = ? AND created_at >= ?
          `)
          .get(platformId, userId, eventType, tenMinsAgo)) as { count: number }
      ).count
    );

    if (
      (eventType === 'login_failed' && recentCount >= 4) ||
      (eventType === 'survey_complete' && recentCount >= 8) ||
      (eventType === 'payout_request' && recentCount >= 2)
    ) {
      const source: FraudSignalSource =
        eventType === 'payout_request' ? 'payout' : eventType === 'survey_complete' ? 'survey' : 'auth';
      if (
        await addFraudSignal({
          platformId,
          userId,
          source,
          signalCode: 'high_velocity',
          severity: 'high',
          scoreDelta: 30,
          details: { eventType, recentCount10m: recentCount + 1 },
          dedupeWindowMinutes: 30,
        })
      ) {
        riskDelta += 30;
      }
    }
  }

  await db.prepare(`
    INSERT INTO user_security_events (
      id, platform_id, user_id, event_type, ip_address, ip_hash, ip_subnet,
      country_code, user_agent, device_hash, timezone, risk_delta, metadata, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    platformId,
    userId ?? null,
    eventType,
    telemetry.ipAddress,
    telemetry.ipHash,
    telemetry.ipSubnet,
    telemetry.countryCode,
    telemetry.userAgent,
    telemetry.deviceHash,
    telemetry.timezone,
    riskDelta,
    JSON.stringify(metadata),
    now
  );

  const riskProfile = userId ? await recomputeUserRiskProfile(platformId, userId, telemetry) : null;
  return { telemetry, riskProfile };
}

export async function getUserRiskSummaryForAdmin(platformId: string, userId: string) {
  const profile = (await db
    .prepare(`SELECT * FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
    .get(platformId, userId)) as Record<string, unknown> | undefined;

  const events = (await db
    .prepare(`
      SELECT id, event_type, ip_address, ip_subnet, ip_hash, country_code, user_agent, device_hash, timezone, risk_delta, metadata, created_at
      FROM user_security_events
      WHERE platform_id = ? AND user_id = ?
      ORDER BY created_at DESC
      LIMIT 25
    `)
    .all(platformId, userId)) as Array<Record<string, unknown>>;

  const signals = (await db
    .prepare(`
      SELECT id, source, signal_code, severity, score_delta, details, resolved_at, resolved_by, created_at
      FROM fraud_signals
      WHERE platform_id = ? AND user_id = ?
      ORDER BY created_at DESC
      LIMIT 25
    `)
    .all(platformId, userId)) as Array<Record<string, unknown>>;

  const knownIps = Array.from(new Set(events.map((e) => String(e.ip_hash || '')).filter(Boolean))).length;
  const knownDevices = Array.from(new Set(events.map((e) => String(e.device_hash || '')).filter(Boolean))).length;

  const ipHashes = Array.from(new Set(events.map((e) => String(e.ip_hash || '')).filter(Boolean)));
  const deviceHashes = Array.from(new Set(events.map((e) => String(e.device_hash || '')).filter(Boolean)));

  const matchedAccountMap = new Map<string, { id: string; username: string; email: string; matchType: string }>();

  for (const iph of ipHashes.slice(0, 5)) {
    const rows = (await db
      .prepare(`
        SELECT DISTINCT u.id, u.username, u.email
        FROM user_security_events e
        JOIN platform_users u ON u.id = e.user_id AND u.platform_id = e.platform_id
        WHERE e.platform_id = ? AND e.ip_hash = ? AND e.user_id != ?
        LIMIT 10
      `)
      .all(platformId, iph, userId)) as Array<{ id: string; username: string; email: string }>;
    for (const r of rows) {
      matchedAccountMap.set(r.id, { ...r, matchType: 'shared_ip' });
    }
  }

  for (const dh of deviceHashes.slice(0, 5)) {
    const rows = (await db
      .prepare(`
        SELECT DISTINCT u.id, u.username, u.email
        FROM user_security_events e
        JOIN platform_users u ON u.id = e.user_id AND u.platform_id = e.platform_id
        WHERE e.platform_id = ? AND e.device_hash = ? AND e.user_id != ?
        LIMIT 10
      `)
      .all(platformId, dh, userId)) as Array<{ id: string; username: string; email: string }>;
    for (const r of rows) {
      const prev = matchedAccountMap.get(r.id);
      matchedAccountMap.set(r.id, {
        ...r,
        matchType: prev ? `${prev.matchType}+device` : 'shared_device',
      });
    }
  }

  return {
    profile: profile
      ? {
          riskScore: Number(profile.risk_score ?? 0),
          riskStatus: String(profile.risk_status ?? 'clear') as RiskStatus,
          payoutHold: Boolean(profile.payout_hold),
          flags: JSON.parse(String(profile.flags ?? '[]')) as string[],
          lastCountry: String(profile.last_country ?? ''),
          lastTimezone: String(profile.last_timezone ?? ''),
          lastIpSubnet: String(profile.last_ip_subnet ?? ''),
          manualOverrideReason: String(profile.manual_override_reason ?? ''),
          lastEvaluatedAt: String(profile.last_evaluated_at ?? ''),
        }
      : {
          riskScore: 0,
          riskStatus: 'clear' as RiskStatus,
          payoutHold: false,
          flags: [],
          lastCountry: '',
          lastTimezone: '',
          lastIpSubnet: '',
          manualOverrideReason: '',
          lastEvaluatedAt: '',
        },
    counters: {
      knownIps,
      knownDevices,
      matchedAccounts: matchedAccountMap.size,
      activeSignals: signals.filter((s) => !s.resolved_at).length,
    },
    matchedAccounts: Array.from(matchedAccountMap.values()),
    events: events.map((e) => ({
      id: String(e.id),
      eventType: String(e.event_type),
      ipAddress: String(e.ip_address ?? ''),
      ipSubnet: String(e.ip_subnet ?? ''),
      countryCode: String(e.country_code ?? ''),
      timezone: String(e.timezone ?? ''),
      deviceHashPrefix: e.device_hash ? String(e.device_hash).slice(0, 12) : '',
      userAgent: String(e.user_agent ?? ''),
      riskDelta: Number(e.risk_delta ?? 0),
      createdAt: String(e.created_at),
    })),
    signals: signals.map((s) => ({
      id: String(s.id),
      source: String(s.source),
      signalCode: String(s.signal_code),
      severity: String(s.severity),
      scoreDelta: Number(s.score_delta ?? 0),
      details: JSON.parse(String(s.details ?? '{}')),
      resolvedAt: s.resolved_at ? String(s.resolved_at) : null,
      createdAt: String(s.created_at),
    })),
  };
}

export async function applyStaffRiskAction(params: {
  platformId: string;
  userId: string;
  action: 'clear' | 'watchlist' | 'hold_payouts' | 'release_payouts' | 'block' | 'unblock';
  staffId: string;
  reason?: string;
}) {
  const { platformId, userId, action, staffId } = params;
  const now = new Date().toISOString();

  // Ensure profile row exists
  await recomputeUserRiskProfile(platformId, userId);

  const currentProfile = (await db
    .prepare(`SELECT manual_override_reason FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
    .get(platformId, userId)) as { manual_override_reason: string } | undefined;
  const { statusOverride, payoutOverride } = parseManualOverrides(currentProfile?.manual_override_reason);

  if (action === 'clear') {
    await db.prepare(`
      UPDATE fraud_signals
      SET resolved_at = ?, resolved_by = ?
      WHERE platform_id = ? AND user_id = ? AND resolved_at IS NULL
    `).run(now, staffId, platformId, userId);
    await db.prepare(`
      UPDATE user_risk_profiles
      SET risk_score = 0, risk_status = 'clear', flags = '[]', payout_hold = 0, manual_override_reason = '', last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(now, platformId, userId);
    await db.prepare(`UPDATE platform_users SET status = 'active' WHERE platform_id = ? AND id = ?`).run(platformId, userId);
    await upsertFraudCase({
      platformId,
      userId,
      reviewStatus: 'cleared',
      reviewNote: params.reason ?? '',
      reviewedBy: staffId,
      reviewedByType: 'staff',
    });
  } else if (action === 'watchlist') {
    const nextOverride = formatManualOverrides('manual:watchlist', payoutOverride);
    await db.prepare(`
      UPDATE user_risk_profiles
      SET risk_status = 'watchlist', manual_override_reason = ?, last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(nextOverride, now, platformId, userId);
    await db.prepare(`UPDATE platform_users SET status = 'active' WHERE platform_id = ? AND id = ?`).run(platformId, userId);
    await upsertFraudCase({
      platformId,
      userId,
      reviewStatus: 'approved_hold',
      reviewNote: params.reason ?? '',
      reviewedBy: staffId,
      reviewedByType: 'staff',
    });
  } else if (action === 'hold_payouts') {
    const nextOverride = formatManualOverrides(statusOverride, 'manual:hold_payouts');
    await db.prepare(`
      UPDATE user_risk_profiles
      SET payout_hold = 1, manual_override_reason = ?, last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(nextOverride, now, platformId, userId);
  } else if (action === 'release_payouts') {
    const nextOverride = formatManualOverrides(statusOverride, 'manual:release_payouts');
    await db.prepare(`
      UPDATE user_risk_profiles
      SET payout_hold = 0, manual_override_reason = ?, last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(nextOverride, now, platformId, userId);
  } else if (action === 'block') {
    await db.prepare(`
      UPDATE user_risk_profiles
      SET risk_status = 'blocked', payout_hold = 1, manual_override_reason = 'manual:blocked', last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(now, platformId, userId);
    await db.prepare(`UPDATE platform_users SET status = 'suspended' WHERE platform_id = ? AND id = ?`).run(platformId, userId);
    await db.prepare(`
      UPDATE user_sessions
      SET revoked_at = ?
      WHERE platform_id = ? AND user_id = ? AND revoked_at IS NULL
    `).run(now, platformId, userId);
    await upsertFraudCase({
      platformId,
      userId,
      reviewStatus: 'confirmed_blocked',
      reviewNote: params.reason ?? '',
      reviewedBy: staffId,
      reviewedByType: 'staff',
    });
  } else if (action === 'unblock') {
    const nextOverride = formatManualOverrides('manual:unblocked', payoutOverride);
    await db.prepare(`
      UPDATE user_risk_profiles
      SET risk_status = 'watchlist', manual_override_reason = ?, last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(nextOverride, now, platformId, userId);
    await db.prepare(`UPDATE platform_users SET status = 'active' WHERE platform_id = ? AND id = ?`).run(platformId, userId);
    await recomputeUserRiskProfile(platformId, userId);
    await upsertFraudCase({
      platformId,
      userId,
      reviewStatus: 'approved',
      reviewNote: params.reason ?? '',
      reviewedBy: staffId,
      reviewedByType: 'staff',
    });
  }

  return getUserRiskSummaryForAdmin(platformId, userId);
}
