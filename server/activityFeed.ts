import crypto from 'node:crypto';
import { db } from './db.ts';
import {
  evaluateSocialRewardEligibility,
  getEffectiveSocialConfig,
  getNetCleanWindowMetrics,
} from './socialGuardrails.ts';
import type {
  ActivityFeedEventType,
  ActivityFeedHandleDisplayMode,
  ActivityFeedItemDto,
  ActivityFeedResponseDto,
  SocialEconomyConfig,
} from './types.ts';

const ALLOWED_METADATA_KEYS = new Set([
  'period',
  'rank',
  'badgeKey',
  'gameTitle',
  'modeFormat',
  'methodCategory',
  'source',
  'scope',
]);

export function anonymizeHandle(username?: string | null): string {
  const clean = String(username ?? '').trim().replace(/\s+/g, '');
  if (!clean) return 'M***r';
  const chars = Array.from(clean);
  if (chars.length === 1) return `${chars[0].toUpperCase()}***`;
  if (chars.length === 2) return `${chars[0].toUpperCase()}*`;
  if (chars.length === 3) return `${chars[0].toUpperCase()}*${chars[2]}`;
  const starCount = Math.min(4, Math.max(2, chars.length - 2));
  return `${chars[0].toUpperCase()}${'*'.repeat(starCount)}${chars[chars.length - 1]}`;
}

export function formatActivityHandle(
  username: string | null | undefined,
  fallbackHandle: string,
  mode: ActivityFeedHandleDisplayMode
): string {
  const raw = (username ?? '').trim();
  if (mode === 'public_username') {
    return raw || fallbackHandle;
  }
  return anonymizeHandle(raw || fallbackHandle);
}

function sanitizeMetadata(
  raw?: Record<string, unknown> | null
): Record<string, string | number | boolean | null> {
  const clean: Record<string, string | number | boolean | null> = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [k, v] of Object.entries(raw)) {
    if (!ALLOWED_METADATA_KEYS.has(k)) continue;
    if (v === null) {
      clean[k] = null;
    } else if (typeof v === 'string') {
      clean[k] = v.slice(0, 80);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      clean[k] = v;
    }
  }
  return clean;
}

export async function emitActivityFeedEvent(params: {
  platformId: string;
  userId?: string | null;
  eventType: ActivityFeedEventType;
  actorHandleFallback?: string;
  amountP?: number | null;
  amountXp?: number | null;
  metricValue?: number | null;
  label: string;
  metadata?: Record<string, unknown>;
  dedupeKey: string;
  configOverride?: SocialEconomyConfig;
  now?: Date;
}): Promise<{ emitted: boolean; reason?: string }> {
  try {
    const config = params.configOverride ?? (await getEffectiveSocialConfig(params.platformId));
    const feedCfg = config.activityFeed;
    if (!feedCfg.enabled) {
      return { emitted: false, reason: 'feed_disabled' };
    }

    if (params.eventType === 'leaderboard_podium' && !feedCfg.includePodiumWins) {
      return { emitted: false, reason: 'podium_disabled' };
    }
    if (params.eventType === 'group_drop_win' && !feedCfg.includeGroupDrops) {
      return { emitted: false, reason: 'group_drops_disabled' };
    }
    if (params.eventType === 'friend_vault_win' && !feedCfg.includeFriendVaults) {
      return { emitted: false, reason: 'friend_vaults_disabled' };
    }

    let actorHandle = anonymizeHandle(params.actorHandleFallback ?? 'Member');

    if (params.userId) {
      const userRow = (await db
        .prepare(`
          SELECT username, status, COALESCE(activity_feed_opt_out, 0) AS opt_out
          FROM platform_users
          WHERE platform_id = ? AND id = ?
          LIMIT 1
        `)
        .get(params.platformId, params.userId)) as
        | { username: string; status: string; opt_out: number }
        | undefined;

      if (!userRow) return { emitted: false, reason: 'user_not_found' };
      if (userRow.status !== 'active') return { emitted: false, reason: 'user_inactive' };
      if (Number(userRow.opt_out ?? 0) !== 0) return { emitted: false, reason: 'user_opted_out' };

      const elig = await evaluateSocialRewardEligibility(params.platformId, params.userId, config);
      if (!elig.eligible) return { emitted: false, reason: 'user_ineligible' };

      // Always snapshot masked handle so raw username is never persisted in the event table
      actorHandle = anonymizeHandle(userRow.username);
    }

    const now = params.now ?? new Date();
    const delayMs = Math.max(0, Math.floor(feedCfg.delaySeconds)) * 1000;
    const createdAt = now.toISOString();
    const visibleAfter = new Date(now.getTime() + delayMs).toISOString();
    const safeMeta = sanitizeMetadata(params.metadata);

    const amountP =
      typeof params.amountP === 'number' && Number.isFinite(params.amountP) && params.amountP > 0
        ? Math.floor(params.amountP)
        : null;
    const amountXp =
      typeof params.amountXp === 'number' && Number.isFinite(params.amountXp) && params.amountXp > 0
        ? Math.floor(params.amountXp)
        : null;
    const metricValue =
      typeof params.metricValue === 'number' && Number.isFinite(params.metricValue)
        ? Math.floor(params.metricValue)
        : null;

    await db
      .prepare(`
        INSERT INTO activity_feed_events (
          id, platform_id, user_id, event_type, actor_handle,
          amount_p, amount_xp, metric_value, label, metadata_json,
          dedupe_key, visible_after, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (platform_id, dedupe_key) DO NOTHING
      `)
      .run(
        crypto.randomUUID(),
        params.platformId,
        params.userId ?? null,
        params.eventType,
        actorHandle,
        amountP,
        amountXp,
        metricValue,
        params.label.slice(0, 160),
        JSON.stringify(safeMeta),
        params.dedupeKey.slice(0, 180),
        visibleAfter,
        createdAt
      );

    return { emitted: true };
  } catch (err) {
    console.warn('[activityFeed] emit failed:', err instanceof Error ? err.message : err);
    return { emitted: false, reason: 'error' };
  }
}

export async function checkAndEmitCleanSurveyMilestone(params: {
  platformId: string;
  userId: string;
  source: 'internal_survey' | 'cpx_postback';
  now?: Date;
}): Promise<void> {
  try {
    const config = await getEffectiveSocialConfig(params.platformId);
    if (!config.activityFeed.enabled) return;

    const milestoneStep = Math.max(1, config.activityFeed.minCleanSurveyMilestone);
    const metrics = await getNetCleanWindowMetrics({
      platformId: params.platformId,
      startIso: '1970-01-01T00:00:00.000Z',
      endIso: '2999-12-31T23:59:59.999Z',
      userId: params.userId,
      configOverride: config,
    });
    const userMetric = metrics[0];
    if (!userMetric) return;

    const cleanCount = userMetric.netSurveysCompleted;
    if (cleanCount <= 0 || cleanCount % milestoneStep !== 0) return;

    await emitActivityFeedEvent({
      platformId: params.platformId,
      userId: params.userId,
      eventType: 'survey_milestone',
      metricValue: cleanCount,
      label: `hit ${cleanCount} clean surveys`,
      metadata: { source: params.source },
      dedupeKey: `survey_milestone_${params.userId}_${cleanCount}`,
      configOverride: config,
      now: params.now,
    });
  } catch (err) {
    console.warn('[activityFeed] survey milestone check failed:', err instanceof Error ? err.message : err);
  }
}

export async function checkAndEmitArenaWinStreak(params: {
  platformId: string;
  userId: string;
  tournamentId: string;
  gameTitle?: string | null;
  modeFormat?: string | null;
  now?: Date;
}): Promise<void> {
  try {
    const config = await getEffectiveSocialConfig(params.platformId);
    if (!config.activityFeed.enabled) return;

    const includeSolo = Boolean(config.activityFeed.includeSoloInArenaStreak);
    if (!includeSolo && params.modeFormat === 'solo_pve_ladder') {
      return;
    }

    const soloFilter = includeSolo ? '' : `AND m.format != 'solo_pve_ladder'`;
    const rows = (await db
      .prepare(`
        SELECT
          e.final_rank,
          e.prize_awarded_p,
          e.status,
          t.settled_at,
          COALESCE(rp.review_status, 'clean') AS replay_status
        FROM arena_entries e
        INNER JOIN arena_tournaments t ON t.id = e.tournament_id
        INNER JOIN arena_modes m ON m.id = t.mode_id
        LEFT JOIN arena_replays rp ON rp.entry_id = e.id AND rp.platform_id = e.platform_id
        WHERE e.platform_id = ?
          AND e.user_id = ?
          AND e.status = 'settled'
          AND t.status = 'settled'
          ${soloFilter}
        ORDER BY COALESCE(t.settled_at, e.submitted_at, e.created_at) DESC
        LIMIT 25
      `)
      .all(params.platformId, params.userId)) as Array<{
      final_rank: number | null;
      prize_awarded_p: number | null;
      replay_status: string;
    }>;

    let streak = 0;
    for (const row of rows) {
      if (row.replay_status === 'staff_voided' || row.replay_status === 'held_for_staff') {
        break;
      }
      if (Number(row.final_rank ?? 0) === 1) {
        streak += 1;
      } else {
        break;
      }
    }

    if (streak < config.activityFeed.minArenaWinStreak) return;

    const gameLabel = params.gameTitle ? String(params.gameTitle).trim() : 'Arena';
    await emitActivityFeedEvent({
      platformId: params.platformId,
      userId: params.userId,
      eventType: 'arena_streak',
      metricValue: streak,
      label: `${streak}-win ${gameLabel} streak`,
      metadata: {
        gameTitle: gameLabel,
        ...(params.modeFormat ? { modeFormat: params.modeFormat } : {}),
      },
      dedupeKey: `arena_streak_${params.tournamentId}_${params.userId}_${streak}`,
      configOverride: config,
      now: params.now,
    });
  } catch (err) {
    console.warn('[activityFeed] arena streak check failed:', err instanceof Error ? err.message : err);
  }
}

export async function getPublicActivityFeed(
  platformId: string,
  viewerUserId?: string | null,
  now: Date = new Date()
): Promise<ActivityFeedResponseDto> {
  const config = await getEffectiveSocialConfig(platformId);
  const feedCfg = config.activityFeed;

  if (!feedCfg.enabled) {
    return {
      enabled: false,
      emptyStateMode: feedCfg.emptyStateMode,
      handleDisplayMode: feedCfg.handleDisplayMode,
      delaySeconds: feedCfg.delaySeconds,
      maxItems: feedCfg.maxItems,
      items: [],
    };
  }

  const nowIso = now.toISOString();
  const limit = Math.max(5, Math.min(200, Math.floor(feedCfg.maxItems)));

  const allowedTypes: ActivityFeedEventType[] = ['survey_milestone', 'payout_paid', 'arena_streak', 'drop_win', 'friend_streak'];
  if (feedCfg.includePodiumWins) allowedTypes.push('leaderboard_podium');
  if (feedCfg.includeGroupDrops) allowedTypes.push('group_drop_win');
  if (feedCfg.includeFriendVaults) allowedTypes.push('friend_vault_win');

  const typePlaceholders = allowedTypes.map(() => '?').join(', ');
  const elig = config.eligibility;

  const rows = (await db
    .prepare(`
      SELECT
        e.id,
        e.user_id,
        e.event_type,
        e.actor_handle,
        e.amount_p,
        e.amount_xp,
        e.metric_value,
        e.label,
        e.metadata_json,
        e.created_at,
        u.username AS current_username,
        u.status AS user_status,
        COALESCE(u.activity_feed_opt_out, 0) AS opt_out,
        COALESCE(r.risk_status, 'clear') AS risk_status,
        COALESCE(r.payout_hold, 0) AS payout_hold,
        COALESCE(fc.review_status, 'none') AS review_status
      FROM activity_feed_events e
      LEFT JOIN platform_users u ON u.platform_id = e.platform_id AND u.id = e.user_id
      LEFT JOIN user_risk_profiles r ON r.platform_id = e.platform_id AND r.user_id = e.user_id
      LEFT JOIN fraud_cases fc ON fc.platform_id = e.platform_id AND fc.user_id = e.user_id
      WHERE e.platform_id = ?
        AND e.visible_after <= ?
        AND e.event_type IN (${typePlaceholders})
      ORDER BY e.visible_after DESC, e.created_at DESC
      LIMIT ?
    `)
    .all(platformId, nowIso, ...allowedTypes, limit * 3)) as Array<{
    id: string;
    user_id: string | null;
    event_type: ActivityFeedEventType;
    actor_handle: string;
    amount_p: number | null;
    amount_xp: number | null;
    metric_value: number | null;
    label: string;
    metadata_json: string;
    created_at: string;
    current_username: string | null;
    user_status: string | null;
    opt_out: number;
    risk_status: string;
    payout_hold: number;
    review_status: string;
  }>;

  const items: ActivityFeedItemDto[] = [];
  for (const row of rows) {
    if (items.length >= limit) break;

    if (row.user_id) {
      if (row.user_status !== 'active') continue;
      if (Number(row.opt_out ?? 0) !== 0) continue;
      if (elig.disqualifyBlocked && (row.risk_status === 'blocked' || row.review_status === 'confirmed_blocked')) {
        continue;
      }
      if (elig.disqualifyPendingReview && row.review_status === 'pending_review') continue;
      if (elig.disqualifyWatchlist && row.risk_status === 'watchlist') continue;
      if (elig.disqualifyApprovedHold && (row.review_status === 'approved_hold' || Boolean(row.payout_hold))) {
        continue;
      }
    }

    let metadata: Record<string, string | number | boolean | null> = {};
    try {
      metadata = sanitizeMetadata(JSON.parse(row.metadata_json || '{}') as Record<string, unknown>);
    } catch {
      metadata = {};
    }

    items.push({
      id: row.id,
      eventType: row.event_type,
      actorHandle: formatActivityHandle(row.current_username, row.actor_handle, feedCfg.handleDisplayMode),
      amountP: row.amount_p !== null && row.amount_p !== undefined ? Number(row.amount_p) : null,
      amountXp: row.amount_xp !== null && row.amount_xp !== undefined ? Number(row.amount_xp) : null,
      metricValue: row.metric_value !== null && row.metric_value !== undefined ? Number(row.metric_value) : null,
      label: row.label,
      metadata,
      createdAt: row.created_at,
      isMine: Boolean(viewerUserId && row.user_id && viewerUserId === row.user_id),
    });
  }

  return {
    enabled: true,
    emptyStateMode: feedCfg.emptyStateMode,
    handleDisplayMode: feedCfg.handleDisplayMode,
    delaySeconds: feedCfg.delaySeconds,
    maxItems: feedCfg.maxItems,
    items,
  };
}
