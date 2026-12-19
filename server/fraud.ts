import crypto from 'node:crypto';
import type { Request } from 'express';
import { db } from './db.ts';
import { extractClientTelemetry, type ClientTelemetry } from './security.ts';
import type {
  FraudSignalSeverity,
  FraudSignalSource,
  RiskStatus,
  SecurityEventType,
} from './types.ts';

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

  let riskStatus: RiskStatus = 'clear';
  if (existing?.manual_override_reason?.startsWith('manual:')) {
    riskStatus = existing.risk_status;
  } else if (riskScore >= 80) {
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

  const payoutHold = existing?.manual_override_reason === 'manual:release_payouts'
    ? false
    : existing?.manual_override_reason === 'manual:hold_payouts'
      ? true
      : autoHold;

  const now = new Date().toISOString();
  const signupIpHash = existing?.signup_ip_hash || telemetry?.ipHash || '';
  const lastIpHash = telemetry?.ipHash || existing?.last_ip_hash || '';
  const lastIpSubnet = telemetry?.ipSubnet || existing?.last_ip_subnet || '';
  const lastDeviceHash = telemetry?.deviceHash || existing?.last_device_hash || '';
  const lastCountry = telemetry?.countryCode || existing?.last_country || '';
  const lastTimezone = telemetry?.timezone || existing?.last_timezone || '';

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
    existing?.manual_override_reason ?? '',
    now
  );

  return { riskScore, riskStatus, payoutHold, flags };
}

export async function checkReferralOverlap(
  platformId: string,
  refereeId: string,
  referrerId: string,
  telemetry?: ClientTelemetry
): Promise<{ hasOverlap: boolean; reason?: string }> {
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
    await recomputeUserRiskProfile(platformId, refereeId, telemetry);
    await recomputeUserRiskProfile(platformId, referrerId);
    return { hasOverlap: true, reason: 'shared_device_referral' };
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
    await recomputeUserRiskProfile(platformId, refereeId, telemetry);
    await recomputeUserRiskProfile(platformId, referrerId);
    return { hasOverlap: true, reason: 'shared_ip_referral' };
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

    // 2. Shared device fingerprint across multiple accounts
    if (telemetry.deviceHash) {
      const otherDeviceUsers = (await db
        .prepare(`
          SELECT DISTINCT user_id FROM user_security_events
          WHERE platform_id = ? AND device_hash = ? AND user_id IS NOT NULL AND user_id != ?
          LIMIT 5
        `)
        .all(platformId, telemetry.deviceHash, userId)) as Array<{ user_id: string }>;

      if (otherDeviceUsers.length > 0 && !loopback) {
        if (
          await addFraudSignal({
            platformId,
            userId,
            source: 'auth',
            signalCode: 'multi_account_device',
            severity: 'high',
            scoreDelta: 30,
            details: { matchedAccounts: otherDeviceUsers.length },
          })
        ) {
          riskDelta += 30;
        }
      }
    }

    // 3. Shared IP clustering (skip strict penalty on local loopback dev preview)
    if (telemetry.ipHash && !loopback) {
      const otherIpUsers = (await db
        .prepare(`
          SELECT DISTINCT user_id FROM user_security_events
          WHERE platform_id = ? AND ip_hash = ? AND user_id IS NOT NULL AND user_id != ?
          LIMIT 5
        `)
        .all(platformId, telemetry.ipHash, userId)) as Array<{ user_id: string }>;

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
          })
        ) {
          riskDelta += 25;
        }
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
  } else if (action === 'watchlist') {
    await db.prepare(`
      UPDATE user_risk_profiles
      SET risk_status = 'watchlist', manual_override_reason = 'manual:watchlist', last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(now, platformId, userId);
  } else if (action === 'hold_payouts') {
    await db.prepare(`
      UPDATE user_risk_profiles
      SET payout_hold = 1, manual_override_reason = 'manual:hold_payouts', last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(now, platformId, userId);
  } else if (action === 'release_payouts') {
    await db.prepare(`
      UPDATE user_risk_profiles
      SET payout_hold = 0, manual_override_reason = 'manual:release_payouts', last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(now, platformId, userId);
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
  } else if (action === 'unblock') {
    await db.prepare(`
      UPDATE user_risk_profiles
      SET risk_status = 'watchlist', manual_override_reason = '', last_evaluated_at = ?
      WHERE platform_id = ? AND user_id = ?
    `).run(now, platformId, userId);
    await db.prepare(`UPDATE platform_users SET status = 'active' WHERE platform_id = ? AND id = ?`).run(platformId, userId);
    await recomputeUserRiskProfile(platformId, userId);
  }

  return getUserRiskSummaryForAdmin(platformId, userId);
}
