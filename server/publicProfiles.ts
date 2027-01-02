import crypto from 'node:crypto';
import { resolveConfigForUser } from './configResolver.ts';
import { db, writeAuditLog } from './db.ts';
import { computeLevelStateForXp } from './levels.ts';
import { checkTextAgainstBlocklist } from './moderation.ts';
import {
  containsExternalUrl,
  evaluateSocialRewardEligibility,
  getEffectiveSocialConfig,
  getNetCleanWindowMetrics,
} from './socialGuardrails.ts';
import type {
  BadgeCutoffRounding,
  BadgeDefinitionDto,
  BadgePercentileMetric,
  BadgeRules,
  BadgeSourceType,
  BadgeTier,
  BadgeWindow,
  PublicBadgeDto,
  PublicProfileDto,
  UserBadgeCatalogItemDto,
} from './types.ts';

export class PublicProfileError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'PublicProfileError';
    this.status = status;
    this.code = code;
  }
}

export interface BadgeCatalogDef {
  badgeKey: string;
  tier: BadgeTier;
  title: string;
  description: string;
  sourceType: BadgeSourceType;
  target: number;
  rules: BadgeRules;
}

export const BADGE_CATALOG: BadgeCatalogDef[] = [
  {
    badgeKey: 'clean_streak_5',
    tier: 'bronze',
    title: 'Steady Reviewer',
    description: 'Completed 5 surveys with verified quality.',
    sourceType: 'streak',
    target: 5,
    rules: { window: 'lifetime' },
  },
  {
    badgeKey: 'clean_streak_25',
    tier: 'silver',
    title: 'Trusted Reviewer',
    description: 'Completed 25 surveys across the platform.',
    sourceType: 'streak',
    target: 25,
    rules: { window: 'lifetime' },
  },
  {
    badgeKey: 'clean_streak_100',
    tier: 'gold',
    title: 'Master Reviewer',
    description: 'Completed 100 surveys with zero quality flags.',
    sourceType: 'streak',
    target: 100,
    rules: { window: 'lifetime' },
  },
  {
    badgeKey: 'top_10_pct',
    tier: 'silver',
    title: 'Top 10% Earner',
    description: 'Ranked among the top 10% of active net-clean earners.',
    sourceType: 'percentile',
    target: 1,
    rules: {
      window: 'lifetime',
      percentilePct: 10,
      metric: 'earnings',
      minPoolSize: 5,
      minSurveys: 3,
      rounding: 'ceil',
    },
  },
  {
    badgeKey: 'top_1_pct',
    tier: 'mythic',
    title: 'Top 1% Elite',
    description: 'Ranked among the top 1% of active net-clean earners.',
    sourceType: 'percentile',
    target: 1,
    rules: {
      window: 'lifetime',
      percentilePct: 1,
      metric: 'earnings',
      minPoolSize: 10,
      minSurveys: 10,
      rounding: 'floor',
    },
  },
  {
    badgeKey: 'group_contributor',
    tier: 'silver',
    title: 'Community Catalyst',
    description: 'Contributed surveys to unlock a platform-wide Group Drop goal.',
    sourceType: 'group_drop',
    target: 1,
    rules: {},
  },
  {
    badgeKey: 'daily_champ',
    tier: 'bronze',
    title: 'Daily Champion',
    description: 'Finished #1 on a Daily net-clean leaderboard.',
    sourceType: 'podium',
    target: 1,
    rules: { matchAnyPodium: false },
  },
  {
    badgeKey: 'weekly_podium',
    tier: 'silver',
    title: 'Weekly Podium',
    description: 'Placed Top 3 on a Weekly net-clean leaderboard.',
    sourceType: 'podium',
    target: 1,
    rules: { matchAnyPodium: false },
  },
  {
    badgeKey: 'weekly_champ',
    tier: 'gold',
    title: 'Weekly Champion',
    description: 'Finished #1 on a Weekly net-clean leaderboard.',
    sourceType: 'podium',
    target: 1,
    rules: { matchAnyPodium: false },
  },
  {
    badgeKey: 'monthly_podium',
    tier: 'gold',
    title: 'Monthly Podium',
    description: 'Placed Top 3 on a Monthly net-clean leaderboard.',
    sourceType: 'podium',
    target: 1,
    rules: { matchAnyPodium: false },
  },
  {
    badgeKey: 'monthly_champ',
    tier: 'mythic',
    title: 'Monthly Titan',
    description: 'Finished #1 on a Monthly net-clean leaderboard.',
    sourceType: 'podium',
    target: 1,
    rules: { matchAnyPodium: false },
  },
];

const BUILT_IN_BADGE_KEYS = new Set(BADGE_CATALOG.map((b) => b.badgeKey));
const VALID_BADGE_TIERS = new Set<string>(['bronze', 'silver', 'gold', 'mythic']);
const VALID_BADGE_SOURCES = new Set<string>([
  'streak',
  'percentile',
  'group_drop',
  'podium',
  'level',
  'perk',
  'arena',
  'custom',
]);
const BADGE_KEY_RE = /^[a-z0-9_]{2,48}$/;

export function normalizeBadgeKeySlug(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  return BADGE_KEY_RE.test(cleaned) ? cleaned : null;
}

const VALID_BADGE_WINDOWS = new Set<string>(['lifetime', 'rolling_7d', 'rolling_30d']);
const VALID_BADGE_METRICS = new Set<string>(['earnings', 'surveys']);
const VALID_BADGE_ROUNDING = new Set<string>(['ceil', 'floor']);

export function normalizeBadgeRules(sourceType: BadgeSourceType, raw: unknown): BadgeRules {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  if (sourceType === 'streak') {
    const window: BadgeWindow =
      typeof obj.window === 'string' && VALID_BADGE_WINDOWS.has(obj.window)
        ? (obj.window as BadgeWindow)
        : 'lifetime';
    return { window };
  }
  if (sourceType === 'percentile') {
    const window: BadgeWindow =
      typeof obj.window === 'string' && VALID_BADGE_WINDOWS.has(obj.window)
        ? (obj.window as BadgeWindow)
        : 'lifetime';
    const metric: BadgePercentileMetric =
      typeof obj.metric === 'string' && VALID_BADGE_METRICS.has(obj.metric)
        ? (obj.metric as BadgePercentileMetric)
        : 'earnings';
    const rounding: BadgeCutoffRounding =
      typeof obj.rounding === 'string' && VALID_BADGE_ROUNDING.has(obj.rounding)
        ? (obj.rounding as BadgeCutoffRounding)
        : 'ceil';
    const pctNum = Math.trunc(Number(obj.percentilePct ?? 10));
    const percentilePct = Number.isFinite(pctNum) ? Math.max(1, Math.min(100, pctNum)) : 10;
    const minPoolNum = Math.trunc(Number(obj.minPoolSize ?? 5));
    const minPoolSize = Number.isFinite(minPoolNum) ? Math.max(1, Math.min(100000, minPoolNum)) : 5;
    const minSurvNum = Math.trunc(Number(obj.minSurveys ?? 1));
    const minSurveys = Number.isFinite(minSurvNum) ? Math.max(0, Math.min(100000, minSurvNum)) : 1;
    return { window, percentilePct, metric, minPoolSize, minSurveys, rounding };
  }
  if (sourceType === 'podium') {
    return { matchAnyPodium: Boolean(obj.matchAnyPodium) };
  }
  return {};
}

function parseRulesJson(sourceType: BadgeSourceType, rawJson: unknown): BadgeRules {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return normalizeBadgeRules(sourceType, {});
  }
  try {
    return normalizeBadgeRules(sourceType, JSON.parse(rawJson));
  } catch {
    return normalizeBadgeRules(sourceType, {});
  }
}

function windowBoundsIso(window: BadgeWindow, now: Date): { startIso: string; endIso: string } {
  if (window === 'rolling_7d') {
    return {
      startIso: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      endIso: now.toISOString(),
    };
  }
  if (window === 'rolling_30d') {
    return {
      startIso: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      endIso: now.toISOString(),
    };
  }
  return {
    startIso: '1970-01-01T00:00:00.000Z',
    endIso: '2999-12-31T23:59:59.999Z',
  };
}

export async function ensureBadgeDefinitions(platformId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  for (let i = 0; i < BADGE_CATALOG.length; i += 1) {
    const def = BADGE_CATALOG[i];
    const rulesJson = JSON.stringify(normalizeBadgeRules(def.sourceType, def.rules));
    await db
      .prepare(`
        INSERT INTO badge_definitions (
          id, platform_id, badge_key, tier, title, description, source_type, target, rules_json,
          is_active, sort_order, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT (platform_id, badge_key) DO NOTHING
      `)
      .run(
        crypto.randomUUID(),
        platformId,
        def.badgeKey,
        def.tier,
        def.title,
        def.description,
        def.sourceType,
        def.target,
        rulesJson,
        (i + 1) * 10,
        nowIso,
        nowIso
      );

    // Backfill default rules_json only if row predates rules_json column (still '{}')
    if (rulesJson !== '{}') {
      await db
        .prepare(`
          UPDATE badge_definitions
          SET rules_json = ?
          WHERE platform_id = ? AND badge_key = ? AND COALESCE(NULLIF(TRIM(rules_json), ''), '{}') = '{}'
        `)
        .run(rulesJson, platformId, def.badgeKey);
    }
  }
}

export async function getPlatformBadgeCatalog(
  platformId: string,
  opts?: { includeInactive?: boolean }
): Promise<Array<BadgeCatalogDef & { isActive: boolean }>> {
  await ensureBadgeDefinitions(platformId);
  const rows = (await db
    .prepare(`
      SELECT badge_key, tier, title, description, source_type, target, rules_json, is_active
      FROM badge_definitions
      WHERE platform_id = ?
        ${opts?.includeInactive ? '' : 'AND COALESCE(is_active, 1) = 1'}
      ORDER BY sort_order ASC, badge_key ASC
    `)
    .all(platformId)) as Array<{
    badge_key: string;
    tier: BadgeTier;
    title: string;
    description: string;
    source_type: BadgeSourceType;
    target: number;
    rules_json: string | null;
    is_active: number;
  }>;

  return rows.map((r) => {
    const sourceType = VALID_BADGE_SOURCES.has(String(r.source_type))
      ? (r.source_type as BadgeSourceType)
      : 'custom';
    return {
      badgeKey: String(r.badge_key),
      tier: VALID_BADGE_TIERS.has(String(r.tier)) ? (r.tier as BadgeTier) : 'bronze',
      title: String(r.title),
      description: String(r.description),
      sourceType,
      target: Math.max(1, Math.trunc(Number(r.target ?? 1))),
      rules: parseRulesJson(sourceType, r.rules_json),
      isActive: Boolean(r.is_active ?? 1),
    };
  });
}

export async function listAdminBadgeDefinitions(platformId: string): Promise<BadgeDefinitionDto[]> {
  await ensureBadgeDefinitions(platformId);
  const rows = (await db
    .prepare(`
      SELECT d.*,
             COALESCE(cnt.earned_count, 0) AS earned_count
      FROM badge_definitions d
      LEFT JOIN (
        SELECT badge_key, COUNT(*) AS earned_count
        FROM user_badges
        WHERE platform_id = ? AND COALESCE(is_suppressed, 0) = 0
        GROUP BY badge_key
      ) cnt ON cnt.badge_key = d.badge_key
      WHERE d.platform_id = ?
      ORDER BY d.sort_order ASC, d.badge_key ASC
    `)
    .all(platformId, platformId)) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const key = String(r.badge_key);
    const sourceType = VALID_BADGE_SOURCES.has(String(r.source_type))
      ? (String(r.source_type) as BadgeSourceType)
      : 'custom';
    return {
      id: String(r.id),
      badgeKey: key,
      tier: VALID_BADGE_TIERS.has(String(r.tier)) ? (String(r.tier) as BadgeTier) : 'bronze',
      title: String(r.title),
      description: String(r.description),
      sourceType,
      target: Math.max(1, Math.trunc(Number(r.target ?? 1))),
      rules: parseRulesJson(sourceType, r.rules_json),
      isActive: Boolean(r.is_active ?? 1),
      sortOrder: Math.trunc(Number(r.sort_order ?? 0)),
      earnedCount: Number(r.earned_count ?? 0),
      isBuiltIn: BUILT_IN_BADGE_KEYS.has(key),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  });
}

export async function createAdminBadgeDefinition(params: {
  platformId: string;
  staffId: string;
  badgeKey: unknown;
  title: unknown;
  description: unknown;
  tier: unknown;
  sourceType: unknown;
  target: unknown;
  rules?: unknown;
  isActive?: unknown;
  sortOrder?: unknown;
}): Promise<BadgeDefinitionDto> {
  await ensureBadgeDefinitions(params.platformId);
  const badgeKey = normalizeBadgeKeySlug(params.badgeKey);
  if (!badgeKey) {
    throw new PublicProfileError(
      400,
      'INVALID_BADGE_KEY',
      'Badge key must be 2–48 chars using lowercase letters, numbers, or underscores.'
    );
  }
  const title = typeof params.title === 'string' ? params.title.trim() : '';
  const description = typeof params.description === 'string' ? params.description.trim() : '';
  if (title.length < 2 || title.length > 60) {
    throw new PublicProfileError(400, 'INVALID_BADGE_TITLE', 'Badge title must be 2–60 characters.');
  }
  if (description.length < 4 || description.length > 160) {
    throw new PublicProfileError(400, 'INVALID_BADGE_DESC', 'Badge description must be 4–160 characters.');
  }
  const tier = typeof params.tier === 'string' && VALID_BADGE_TIERS.has(params.tier) ? (params.tier as BadgeTier) : 'bronze';
  const sourceType =
    typeof params.sourceType === 'string' && VALID_BADGE_SOURCES.has(params.sourceType)
      ? (params.sourceType as BadgeSourceType)
      : 'custom';
  const target = Math.max(1, Math.min(100000, Math.trunc(Number(params.target ?? 1) || 1)));
  const rules = normalizeBadgeRules(sourceType, params.rules);
  const isActive = params.isActive === undefined ? true : Boolean(params.isActive);
  const sortOrder = Math.max(0, Math.min(9999, Math.trunc(Number(params.sortOrder ?? 500) || 500)));

  const existing = await db
    .prepare(`SELECT 1 AS found FROM badge_definitions WHERE platform_id = ? AND badge_key = ? LIMIT 1`)
    .get(params.platformId, badgeKey);
  if (existing) {
    throw new PublicProfileError(409, 'BADGE_KEY_EXISTS', `Badge "${badgeKey}" already exists on this platform.`);
  }

  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await db
    .prepare(`
      INSERT INTO badge_definitions (
        id, platform_id, badge_key, tier, title, description, source_type, target, rules_json,
        is_active, sort_order, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      params.platformId,
      badgeKey,
      tier,
      title,
      description,
      sourceType,
      target,
      JSON.stringify(rules),
      isActive ? 1 : 0,
      sortOrder,
      nowIso,
      nowIso
    );

  await writeAuditLog({
    actorType: 'staff',
    actorId: params.staffId,
    platformId: params.platformId,
    action: 'badge.create',
    targetType: 'badge_definition',
    targetId: badgeKey,
    diff: { badgeKey, title, description, tier, sourceType, target, rules, isActive, sortOrder },
  });

  return {
    id,
    badgeKey,
    tier,
    title,
    description,
    sourceType,
    target,
    rules,
    isActive,
    sortOrder,
    earnedCount: 0,
    isBuiltIn: BUILT_IN_BADGE_KEYS.has(badgeKey),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function updateAdminBadgeDefinition(params: {
  platformId: string;
  staffId: string;
  badgeKey: string;
  title?: unknown;
  description?: unknown;
  tier?: unknown;
  sourceType?: unknown;
  target?: unknown;
  rules?: unknown;
  isActive?: unknown;
  sortOrder?: unknown;
}): Promise<BadgeDefinitionDto> {
  await ensureBadgeDefinitions(params.platformId);
  const existing = (await db
    .prepare(`SELECT * FROM badge_definitions WHERE platform_id = ? AND badge_key = ? LIMIT 1`)
    .get(params.platformId, params.badgeKey)) as Record<string, unknown> | undefined;

  if (!existing) {
    throw new PublicProfileError(404, 'BADGE_NOT_FOUND', 'Badge definition not found.');
  }

  const nextTitle = params.title !== undefined ? (typeof params.title === 'string' ? params.title.trim() : '') : String(existing.title);
  const nextDesc =
    params.description !== undefined
      ? typeof params.description === 'string'
        ? params.description.trim()
        : ''
      : String(existing.description);
  if (nextTitle.length < 2 || nextTitle.length > 60) {
    throw new PublicProfileError(400, 'INVALID_BADGE_TITLE', 'Badge title must be 2–60 characters.');
  }
  if (nextDesc.length < 4 || nextDesc.length > 160) {
    throw new PublicProfileError(400, 'INVALID_BADGE_DESC', 'Badge description must be 4–160 characters.');
  }

  const nextTier =
    params.tier !== undefined && typeof params.tier === 'string' && VALID_BADGE_TIERS.has(params.tier)
      ? (params.tier as BadgeTier)
      : (String(existing.tier) as BadgeTier);
  const nextSourceType =
    params.sourceType !== undefined &&
    typeof params.sourceType === 'string' &&
    VALID_BADGE_SOURCES.has(params.sourceType)
      ? (params.sourceType as BadgeSourceType)
      : (String(existing.source_type) as BadgeSourceType);
  const nextTarget =
    params.target !== undefined
      ? Math.max(1, Math.min(100000, Math.trunc(Number(params.target) || 1)))
      : Math.max(1, Math.trunc(Number(existing.target ?? 1)));
  const prevRules = parseRulesJson(String(existing.source_type) as BadgeSourceType, existing.rules_json);
  const nextRules =
    params.rules !== undefined
      ? normalizeBadgeRules(nextSourceType, params.rules)
      : normalizeBadgeRules(nextSourceType, prevRules);
  const nextIsActive = params.isActive !== undefined ? Boolean(params.isActive) : Boolean(existing.is_active ?? 1);
  const nextSortOrder =
    params.sortOrder !== undefined
      ? Math.max(0, Math.min(9999, Math.trunc(Number(params.sortOrder) || 0)))
      : Math.trunc(Number(existing.sort_order ?? 0));

  const nowIso = new Date().toISOString();
  await db
    .prepare(`
      UPDATE badge_definitions
      SET tier = ?, title = ?, description = ?, source_type = ?, target = ?, rules_json = ?,
          is_active = ?, sort_order = ?, updated_at = ?
      WHERE platform_id = ? AND badge_key = ?
    `)
    .run(
      nextTier,
      nextTitle,
      nextDesc,
      nextSourceType,
      nextTarget,
      JSON.stringify(nextRules),
      nextIsActive ? 1 : 0,
      nextSortOrder,
      nowIso,
      params.platformId,
      params.badgeKey
    );

  // Immediately propagate updated display metadata to non-suppressed earned badges
  await db
    .prepare(`
      UPDATE user_badges
      SET tier = ?, title = ?, description = ?, updated_at = ?
      WHERE platform_id = ? AND badge_key = ? AND COALESCE(is_suppressed, 0) = 0
    `)
    .run(nextTier, nextTitle, nextDesc, nowIso, params.platformId, params.badgeKey);

  await writeAuditLog({
    actorType: 'staff',
    actorId: params.staffId,
    platformId: params.platformId,
    action: 'badge.update',
    targetType: 'badge_definition',
    targetId: params.badgeKey,
    diff: {
      before: {
        title: existing.title,
        description: existing.description,
        tier: existing.tier,
        sourceType: existing.source_type,
        target: existing.target,
        rules: prevRules,
        isActive: Boolean(existing.is_active ?? 1),
      },
      after: {
        title: nextTitle,
        description: nextDesc,
        tier: nextTier,
        sourceType: nextSourceType,
        target: nextTarget,
        rules: nextRules,
        isActive: nextIsActive,
      },
    },
  });

  const earnedRow = (await db
    .prepare(`SELECT COUNT(*) AS cnt FROM user_badges WHERE platform_id = ? AND badge_key = ? AND COALESCE(is_suppressed, 0) = 0`)
    .get(params.platformId, params.badgeKey)) as { cnt: number } | undefined;

  return {
    id: String(existing.id),
    badgeKey: params.badgeKey,
    tier: nextTier,
    title: nextTitle,
    description: nextDesc,
    sourceType: nextSourceType,
    target: nextTarget,
    rules: nextRules,
    isActive: nextIsActive,
    sortOrder: nextSortOrder,
    earnedCount: Number(earnedRow?.cnt ?? 0),
    isBuiltIn: BUILT_IN_BADGE_KEYS.has(params.badgeKey),
    createdAt: String(existing.created_at),
    updatedAt: nowIso,
  };
}

export async function deleteAdminBadgeDefinition(params: {
  platformId: string;
  staffId: string;
  badgeKey: string;
}): Promise<{ deleted: boolean; badgeKey: string }> {
  await ensureBadgeDefinitions(params.platformId);
  if (BUILT_IN_BADGE_KEYS.has(params.badgeKey)) {
    throw new PublicProfileError(
      400,
      'BUILTIN_BADGE_PROTECTED',
      'Built-in badges cannot be deleted — disable the badge instead to hide it from earning.'
    );
  }
  const existing = await db
    .prepare(`SELECT id, title FROM badge_definitions WHERE platform_id = ? AND badge_key = ? LIMIT 1`)
    .get(params.platformId, params.badgeKey) as { id: string; title: string } | undefined;
  if (!existing) {
    throw new PublicProfileError(404, 'BADGE_NOT_FOUND', 'Badge definition not found.');
  }

  await db
    .prepare(`DELETE FROM badge_definitions WHERE platform_id = ? AND badge_key = ?`)
    .run(params.platformId, params.badgeKey);

  await writeAuditLog({
    actorType: 'staff',
    actorId: params.staffId,
    platformId: params.platformId,
    action: 'badge.delete',
    targetType: 'badge_definition',
    targetId: params.badgeKey,
    diff: { title: existing.title },
  });

  return { deleted: true, badgeKey: params.badgeKey };
}

export async function awardUserBadge(params: {
  platformId: string;
  userId: string;
  badgeKey: string;
  sourceTypeFallback?: BadgeSourceType;
  metadata?: Record<string, unknown>;
  allowInactive?: boolean;
}): Promise<{ awarded: boolean; suppressed: boolean; badgeKey: string; title: string | null }> {
  const cleanKey = normalizeBadgeKeySlug(params.badgeKey);
  if (!cleanKey) {
    return { awarded: false, suppressed: false, badgeKey: '', title: null };
  }

  await ensureBadgeDefinitions(params.platformId);

  const existingRow = (await db
    .prepare(`SELECT id, COALESCE(is_suppressed, 0) AS is_suppressed FROM user_badges WHERE platform_id = ? AND user_id = ? AND badge_key = ? LIMIT 1`)
    .get(params.platformId, params.userId, cleanKey)) as { id: string; is_suppressed: number } | undefined;

  if (existingRow && Boolean(existingRow.is_suppressed)) {
    return { awarded: false, suppressed: true, badgeKey: cleanKey, title: null };
  }

  const defRow = (await db
    .prepare(`SELECT badge_key, tier, title, description, source_type, is_active FROM badge_definitions WHERE platform_id = ? AND badge_key = ? LIMIT 1`)
    .get(params.platformId, cleanKey)) as
    | {
        badge_key: string;
        tier: BadgeTier;
        title: string;
        description: string;
        source_type: BadgeSourceType;
        is_active: number;
      }
    | undefined;

  if (!defRow || (!params.allowInactive && !Boolean(defRow.is_active ?? 1))) {
    return { awarded: false, suppressed: false, badgeKey: cleanKey, title: null };
  }

  const nowIso = new Date().toISOString();
  const sourceType = params.sourceTypeFallback ?? defRow.source_type ?? 'custom';
  await db
    .prepare(`
      INSERT INTO user_badges (
        id, platform_id, user_id, badge_key, tier, title, description, source_type,
        metadata_json, is_suppressed, awarded_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      ON CONFLICT (platform_id, user_id, badge_key) DO UPDATE SET
        tier = excluded.tier,
        title = excluded.title,
        description = excluded.description,
        updated_at = excluded.updated_at
      WHERE COALESCE(user_badges.is_suppressed, 0) = 0
    `)
    .run(
      crypto.randomUUID(),
      params.platformId,
      params.userId,
      defRow.badge_key,
      defRow.tier,
      defRow.title,
      defRow.description,
      sourceType,
      JSON.stringify(params.metadata ?? {}),
      nowIso,
      nowIso
    );

  return { awarded: true, suppressed: false, badgeKey: defRow.badge_key, title: defRow.title };
}

export interface BadgeSyncSummary {
  cleanSurveysCompleted: number;
  topPercentileLabel: string | null;
  isTop10Pct: boolean;
  isTop1Pct: boolean;
  earnedKeys: Set<string>;
}

export async function syncUserBadges(
  platformId: string,
  userId: string,
  now: Date = new Date()
): Promise<BadgeSyncSummary> {
  const nowIso = now.toISOString();
  const config = await getEffectiveSocialConfig(platformId);
  const elig = await evaluateSocialRewardEligibility(platformId, userId, config);
  const platformCatalog = await getPlatformBadgeCatalog(platformId);

  // Lazy-cache window metrics only for windows actually referenced by active badges (+ lifetime for summary)
  const metricsByWindow = new Map<BadgeWindow, Awaited<ReturnType<typeof getNetCleanWindowMetrics>>>();
  const getWindowMetrics = async (win: BadgeWindow) => {
    const cached = metricsByWindow.get(win);
    if (cached) return cached;
    const { startIso, endIso } = windowBoundsIso(win, now);
    const list = await getNetCleanWindowMetrics({
      platformId,
      startIso,
      endIso,
      configOverride: config,
    });
    metricsByWindow.set(win, list);
    return list;
  };

  const lifetimeMetrics = await getWindowMetrics('lifetime');
  const userLifetime = lifetimeMetrics.find((m) => m.userId === userId);
  const cleanSurveysCompleted = Math.max(0, userLifetime?.netSurveysCompleted ?? 0);

  // Eligible account pool for dynamic percentile rankings
  const statusRows = (await db
    .prepare(`
      SELECT
        u.id AS user_id,
        u.status AS user_status,
        COALESCE(r.risk_status, 'clear') AS risk_status,
        COALESCE(r.payout_hold, 0) AS payout_hold,
        COALESCE(fc.review_status, 'none') AS review_status
      FROM platform_users u
      LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
      LEFT JOIN fraud_cases fc ON fc.platform_id = u.platform_id AND fc.user_id = u.id
      WHERE u.platform_id = ?
    `)
    .all(platformId)) as Array<{
    user_id: string;
    user_status: string;
    risk_status: string;
    payout_hold: number;
    review_status: string;
  }>;

  const eligibleSet = new Set<string>();
  for (const row of statusRows) {
    if (row.user_status !== 'active') continue;
    if (config.eligibility.disqualifyBlocked && (row.risk_status === 'blocked' || row.review_status === 'confirmed_blocked')) {
      continue;
    }
    if (config.eligibility.disqualifyPendingReview && row.review_status === 'pending_review') {
      continue;
    }
    if (config.eligibility.disqualifyWatchlist && row.risk_status === 'watchlist') {
      continue;
    }
    if (config.eligibility.disqualifyApprovedHold && (row.review_status === 'approved_hold' || Boolean(row.payout_hold))) {
      continue;
    }
    eligibleSet.add(row.user_id);
  }

  // Podium award counts per badge_key + total podium awards
  const podiumRows = (await db
    .prepare(`
      SELECT badge_key, COUNT(*) AS cnt
      FROM leaderboard_podium_awards
      WHERE platform_id = ? AND user_id = ?
      GROUP BY badge_key
    `)
    .all(platformId, userId)) as Array<{ badge_key: string | null; cnt: number }>;
  const podiumCountByKey = new Map<string, number>();
  let totalPodiumAwards = 0;
  for (const r of podiumRows) {
    const c = Number(r.cnt ?? 0);
    totalPodiumAwards += c;
    if (r.badge_key) {
      podiumCountByKey.set(String(r.badge_key), (podiumCountByKey.get(String(r.badge_key)) ?? 0) + c);
    }
  }

  // Group Drop distinct unlocked cycles contributed to
  const gdContribRow = (await db
    .prepare(`
      SELECT COUNT(DISTINCT c.cycle_id) AS cnt
      FROM group_drop_contributions c
      INNER JOIN group_drop_cycles g ON g.id = c.cycle_id
      WHERE c.platform_id = ? AND c.user_id = ? AND g.status IN ('boost_live', 'completed')
    `)
    .get(platformId, userId)) as { cnt: number } | undefined;
  const groupDropCyclesContributed = Number(gdContribRow?.cnt ?? 0);

  const suppressedRows = (await db
    .prepare(`SELECT badge_key FROM user_badges WHERE platform_id = ? AND user_id = ? AND COALESCE(is_suppressed, 0) = 1`)
    .all(platformId, userId)) as Array<{ badge_key: string }>;
  const suppressedKeys = new Set(suppressedRows.map((r) => String(r.badge_key)));

  const earnedKeys = new Set<string>();
  let bestPercentilePct: number | null = null;

  for (const def of platformCatalog) {
    if (suppressedKeys.has(def.badgeKey)) {
      continue;
    }

    let shouldHave = false;
    if (def.sourceType === 'streak') {
      const win: BadgeWindow = def.rules.window ?? 'lifetime';
      const wMetrics = await getWindowMetrics(win);
      const uMetric = wMetrics.find((m) => m.userId === userId);
      const count = Math.max(0, uMetric?.netSurveysCompleted ?? 0);
      shouldHave = elig.eligible && count >= def.target;
    } else if (def.sourceType === 'percentile') {
      const win: BadgeWindow = def.rules.window ?? 'lifetime';
      const metric: BadgePercentileMetric = def.rules.metric ?? 'earnings';
      const pct = Math.max(1, Math.min(100, Math.trunc(def.rules.percentilePct ?? 10)));
      const minPoolSize = Math.max(1, Math.trunc(def.rules.minPoolSize ?? 5));
      const minSurveys = Math.max(0, Math.trunc(def.rules.minSurveys ?? 1));
      const rounding: BadgeCutoffRounding = def.rules.rounding ?? 'ceil';

      const wMetrics = await getWindowMetrics(win);
      const pool = wMetrics
        .filter((m) => {
          if (!eligibleSet.has(m.userId)) return false;
          if (metric === 'earnings') return m.netSurveysCompleted >= 1 && m.netEarningsP > 0;
          return m.netSurveysCompleted >= 1;
        })
        .sort((a, b) =>
          metric === 'earnings'
            ? b.netEarningsP - a.netEarningsP || b.netSurveysCompleted - a.netSurveysCompleted
            : b.netSurveysCompleted - a.netSurveysCompleted || b.netEarningsP - a.netEarningsP
        );

      const uMetric = wMetrics.find((m) => m.userId === userId);
      const userSurveys = Math.max(0, uMetric?.netSurveysCompleted ?? 0);
      const userIdx = pool.findIndex((m) => m.userId === userId);
      const userRank = userIdx >= 0 ? userIdx + 1 : null;

      if (elig.eligible && userRank !== null && pool.length >= minPoolSize && userSurveys >= minSurveys) {
        const rawCut = pool.length * (pct / 100);
        const cutoff = Math.max(1, rounding === 'floor' ? Math.floor(rawCut) : Math.ceil(rawCut));
        if (userRank <= cutoff) {
          shouldHave = true;
          if (bestPercentilePct === null || pct < bestPercentilePct) {
            bestPercentilePct = pct;
          }
        }
      }
    } else if (def.sourceType === 'group_drop') {
      shouldHave = groupDropCyclesContributed >= def.target;
    } else if (def.sourceType === 'podium') {
      const cnt = def.rules.matchAnyPodium ? totalPodiumAwards : podiumCountByKey.get(def.badgeKey) ?? 0;
      shouldHave = cnt >= def.target;
    } else {
      // level, perk, arena, custom badges are granted explicitly when earned
      continue;
    }

    if (shouldHave) {
      earnedKeys.add(def.badgeKey);
      await db
        .prepare(`
          INSERT INTO user_badges (
            id, platform_id, user_id, badge_key, tier, title, description, source_type, metadata_json, is_suppressed, awarded_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', 0, ?, ?)
          ON CONFLICT (platform_id, user_id, badge_key) DO UPDATE SET
            tier = excluded.tier,
            title = excluded.title,
            description = excluded.description,
            updated_at = excluded.updated_at
          WHERE COALESCE(user_badges.is_suppressed, 0) = 0
        `)
        .run(
          crypto.randomUUID(),
          platformId,
          userId,
          def.badgeKey,
          def.tier,
          def.title,
          def.description,
          def.sourceType,
          nowIso,
          nowIso
        );
    } else if (def.sourceType === 'streak' || def.sourceType === 'percentile') {
      // Revoke dynamic streak/percentile badges when ineligible or below configured rule threshold
      await db
        .prepare(`
          DELETE FROM user_badges
          WHERE platform_id = ? AND user_id = ? AND badge_key = ? AND COALESCE(is_suppressed, 0) = 0
        `)
        .run(platformId, userId, def.badgeKey);
    }
  }

  const topPercentileLabel = bestPercentilePct !== null ? `Top ${bestPercentilePct}%` : null;
  const isTop1Pct = bestPercentilePct !== null && bestPercentilePct <= 1;
  const isTop10Pct = bestPercentilePct !== null && bestPercentilePct <= 10;

  // Also include any custom podium badges awarded outside the core catalog (excluding suppressed)
  const existingRows = (await db
    .prepare(`SELECT badge_key FROM user_badges WHERE platform_id = ? AND user_id = ? AND COALESCE(is_suppressed, 0) = 0`)
    .all(platformId, userId)) as Array<{ badge_key: string }>;
  const allEarnedKeys = new Set(existingRows.map((r) => String(r.badge_key)));

  const userRow = (await db
    .prepare(`SELECT featured_badge_key FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, userId)) as { featured_badge_key: string | null } | undefined;

  if (userRow?.featured_badge_key && !allEarnedKeys.has(userRow.featured_badge_key)) {
    await db
      .prepare(`UPDATE platform_users SET featured_badge_key = NULL WHERE platform_id = ? AND id = ?`)
      .run(platformId, userId);
  }

  return {
    cleanSurveysCompleted,
    topPercentileLabel,
    isTop10Pct,
    isTop1Pct,
    earnedKeys: allEarnedKeys,
  };
}

export async function getUserBadgeCatalog(
  platformId: string,
  userId: string
): Promise<{
  badges: UserBadgeCatalogItemDto[];
  cleanSurveysCompleted: number;
  topPercentileLabel: string | null;
  bio: string | null;
  publicProfileEnabled: boolean;
  featuredBadgeKey: string | null;
}> {
  const sync = await syncUserBadges(platformId, userId);

  const earnedRows = (await db
    .prepare(`
      SELECT badge_key, tier, title, description, source_type, awarded_at
      FROM user_badges
      WHERE platform_id = ? AND user_id = ? AND COALESCE(is_suppressed, 0) = 0
    `)
    .all(platformId, userId)) as Array<{
    badge_key: string;
    tier: BadgeTier;
    title: string;
    description: string;
    source_type: BadgeSourceType;
    awarded_at: string;
  }>;

  const earnedMap = new Map(earnedRows.map((r) => [r.badge_key, r]));
  const platformCatalog = await getPlatformBadgeCatalog(platformId);
  const catalogKeys = new Set(platformCatalog.map((b) => b.badgeKey));

  const badges: UserBadgeCatalogItemDto[] = platformCatalog.map((def) => {
    const earned = earnedMap.get(def.badgeKey);
    const progressCurrent =
      def.sourceType === 'streak'
        ? Math.min(sync.cleanSurveysCompleted, def.target)
        : earned
          ? def.target
          : 0;
    return {
      badgeKey: def.badgeKey,
      tier: def.tier,
      title: def.title,
      description: def.description,
      sourceType: def.sourceType,
      earned: Boolean(earned),
      awardedAt: earned ? String(earned.awarded_at) : null,
      progressCurrent,
      progressTarget: def.target,
    };
  });

  // Include any custom podium badges configured by admin outside defaults
  for (const row of earnedRows) {
    if (!catalogKeys.has(row.badge_key)) {
      badges.push({
        badgeKey: row.badge_key,
        tier: row.tier,
        title: row.title,
        description: row.description,
        sourceType: row.source_type,
        earned: true,
        awardedAt: String(row.awarded_at),
        progressCurrent: 1,
        progressTarget: 1,
      });
    }
  }

  const userRow = (await db
    .prepare(`
      SELECT bio, COALESCE(public_profile_enabled, 1) AS public_profile_enabled, featured_badge_key
      FROM platform_users
      WHERE platform_id = ? AND id = ?
      LIMIT 1
    `)
    .get(platformId, userId)) as
    | { bio: string | null; public_profile_enabled: number; featured_badge_key: string | null }
    | undefined;

  return {
    badges,
    cleanSurveysCompleted: sync.cleanSurveysCompleted,
    topPercentileLabel: sync.topPercentileLabel,
    bio: userRow?.bio ? String(userRow.bio) : null,
    publicProfileEnabled: Boolean(userRow?.public_profile_enabled ?? 1),
    featuredBadgeKey: userRow?.featured_badge_key ? String(userRow.featured_badge_key) : null,
  };
}

export async function getPublicProfileByUsername(
  platformId: string,
  username: string,
  viewerUserId: string
): Promise<PublicProfileDto | null> {
  const viewerRow = (await db
    .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, viewerUserId)) as { level?: number } | undefined;

  const resolvedViewer = await resolveConfigForUser(platformId, viewerUserId, Number(viewerRow?.level ?? 1));
  const gate = resolvedViewer.effective.displaySettings['feature.public_profiles'];
  if (gate && gate.type !== 'display') {
    throw new PublicProfileError(
      403,
      'FEATURE_DISABLED',
      gate.unlockRequirement || 'Public member profiles are currently unavailable.'
    );
  }

  const cleanUsername = username.trim();
  if (!cleanUsername) return null;

  const target = (await db
    .prepare(`
      SELECT
        u.id,
        u.username,
        u.xp,
        u.level,
        u.status,
        u.created_at,
        u.bio,
        COALESCE(u.public_profile_enabled, 1) AS public_profile_enabled,
        u.featured_badge_key,
        COALESCE(r.risk_status, 'clear') AS risk_status,
        COALESCE(fc.review_status, 'none') AS review_status
      FROM platform_users u
      LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
      LEFT JOIN fraud_cases fc ON fc.platform_id = u.platform_id AND fc.user_id = u.id
      WHERE u.platform_id = ? AND LOWER(u.username) = LOWER(?)
      LIMIT 1
    `)
    .get(platformId, cleanUsername)) as
    | {
        id: string;
        username: string;
        xp: number;
        level: number;
        status: string;
        created_at: string;
        bio: string | null;
        public_profile_enabled: number;
        featured_badge_key: string | null;
        risk_status: string;
        review_status: string;
      }
    | undefined;

  if (!target) return null;
  if (target.status !== 'active') return null;

  const isCurrentUser = target.id === viewerUserId;
  const isBlocked = target.risk_status === 'blocked' || target.review_status === 'confirmed_blocked';
  if (isBlocked && !isCurrentUser) return null;

  const publicProfileEnabled = Boolean(target.public_profile_enabled ?? 1);
  if (!publicProfileEnabled && !isCurrentUser) return null;

  const sync = await syncUserBadges(platformId, target.id);
  const levelProgress = await computeLevelStateForXp(platformId, Number(target.xp ?? 0));

  const hostedRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM internal_surveys
      WHERE platform_id = ?
        AND COALESCE(is_community, 0) = 1
        AND created_by = ?
        AND moderation_status = 'active'
        AND is_active = 1
    `)
    .get(platformId, target.id)) as { cnt: number } | undefined;

  const podiumCountRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM leaderboard_podium_awards
      WHERE platform_id = ? AND user_id = ?
    `)
    .get(platformId, target.id)) as { cnt: number } | undefined;

  const badgeRows = (await db
    .prepare(`
      SELECT badge_key, tier, title, description, source_type, awarded_at
      FROM user_badges
      WHERE platform_id = ? AND user_id = ? AND COALESCE(is_suppressed, 0) = 0
      ORDER BY awarded_at DESC
    `)
    .all(platformId, target.id)) as Array<{
    badge_key: string;
    tier: BadgeTier;
    title: string;
    description: string;
    source_type: BadgeSourceType;
    awarded_at: string;
  }>;

  const badges: PublicBadgeDto[] = badgeRows.map((b) => ({
    badgeKey: String(b.badge_key),
    tier: b.tier,
    title: String(b.title),
    description: String(b.description),
    sourceType: b.source_type,
    awardedAt: String(b.awarded_at),
  }));

  const refreshedUser = (await db
    .prepare(`SELECT featured_badge_key FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, target.id)) as { featured_badge_key: string | null } | undefined;

  return {
    username: String(target.username),
    level: levelProgress.level,
    rankTitle: levelProgress.tierTitle || 'Member',
    memberSince: String(target.created_at),
    bio: target.bio ? String(target.bio) : null,
    publicProfileEnabled,
    featuredBadgeKey: refreshedUser?.featured_badge_key ? String(refreshedUser.featured_badge_key) : null,
    topPercentileLabel: sync.topPercentileLabel,
    stats: {
      cleanSurveysCompleted: sync.cleanSurveysCompleted,
      communitySurveysHosted: Number(hostedRow?.cnt ?? 0),
      podiumFinishes: Number(podiumCountRow?.cnt ?? 0),
    },
    badges,
    isCurrentUser,
  };
}

export async function updateUserProfileSettings(
  platformId: string,
  userId: string,
  input: {
    publicProfileEnabled?: unknown;
    bio?: unknown;
    featuredBadgeKey?: unknown;
  }
): Promise<{
  publicProfileEnabled: boolean;
  bio: string | null;
  featuredBadgeKey: string | null;
}> {
  const existing = (await db
    .prepare(`
      SELECT bio, COALESCE(public_profile_enabled, 1) AS public_profile_enabled, featured_badge_key
      FROM platform_users
      WHERE platform_id = ? AND id = ?
      LIMIT 1
    `)
    .get(platformId, userId)) as
    | { bio: string | null; public_profile_enabled: number; featured_badge_key: string | null }
    | undefined;

  if (!existing) {
    throw new PublicProfileError(404, 'USER_NOT_FOUND', 'User not found.');
  }

  let nextPublicEnabled = Boolean(existing.public_profile_enabled ?? 1);
  if (input.publicProfileEnabled !== undefined) {
    if (typeof input.publicProfileEnabled !== 'boolean') {
      throw new PublicProfileError(400, 'INVALID_PROFILE_VISIBILITY', 'publicProfileEnabled must be a boolean.');
    }
    nextPublicEnabled = input.publicProfileEnabled;
  }

  let nextBio: string | null = existing.bio ? String(existing.bio) : null;
  if (input.bio !== undefined) {
    if (input.bio === null) {
      nextBio = null;
    } else if (typeof input.bio === 'string') {
      const cleaned = input.bio.trim().replace(/\s+/g, ' ');
      if (cleaned.length > 160) {
        throw new PublicProfileError(400, 'BIO_TOO_LONG', 'Bio must be 160 characters or fewer.');
      }
      if (cleaned.length === 0) {
        nextBio = null;
      } else {
        if (containsExternalUrl(cleaned)) {
          throw new PublicProfileError(400, 'BIO_URLS_NOT_ALLOWED', 'Links and website URLs are not allowed in your bio.');
        }
        const modCheck = await checkTextAgainstBlocklist(cleaned);
        if (modCheck.blocked) {
          throw new PublicProfileError(
            400,
            'BIO_MODERATION_BLOCKED',
            'Your bio contains restricted wording. Please edit it and try again.'
          );
        }
        nextBio = cleaned;
      }
    } else {
      throw new PublicProfileError(400, 'INVALID_BIO', 'Bio must be a string or null.');
    }
  }

  const sync = await syncUserBadges(platformId, userId);

  let nextFeaturedBadgeKey: string | null = existing.featured_badge_key ? String(existing.featured_badge_key) : null;
  if (input.featuredBadgeKey !== undefined) {
    if (input.featuredBadgeKey === null || input.featuredBadgeKey === '') {
      nextFeaturedBadgeKey = null;
    } else if (typeof input.featuredBadgeKey === 'string') {
      const candidateKey = input.featuredBadgeKey.trim();
      if (!sync.earnedKeys.has(candidateKey)) {
        throw new PublicProfileError(
          400,
          'BADGE_NOT_EARNED',
          'You can only feature a badge you have unlocked.'
        );
      }
      nextFeaturedBadgeKey = candidateKey;
    } else {
      throw new PublicProfileError(400, 'INVALID_BADGE', 'featuredBadgeKey must be a string or null.');
    }
  } else if (nextFeaturedBadgeKey && !sync.earnedKeys.has(nextFeaturedBadgeKey)) {
    nextFeaturedBadgeKey = null;
  }

  await db
    .prepare(`
      UPDATE platform_users
      SET bio = ?,
          public_profile_enabled = ?,
          featured_badge_key = ?
      WHERE platform_id = ? AND id = ?
    `)
    .run(nextBio, nextPublicEnabled ? 1 : 0, nextFeaturedBadgeKey, platformId, userId);

  return {
    publicProfileEnabled: nextPublicEnabled,
    bio: nextBio,
    featuredBadgeKey: nextFeaturedBadgeKey,
  };
}

export interface AdminUserPublicBadge extends PublicBadgeDto {
  isSuppressed: boolean;
  suppressedReason: string | null;
}

export interface AdminUserPublicProfileSnapshot {
  username: string;
  level: number;
  rankTitle: string;
  memberSince: string;
  bio: string | null;
  publicProfileEnabled: boolean;
  featuredBadgeKey: string | null;
  topPercentileLabel: string | null;
  openReportsCount: number;
  stats: {
    surveysCompleted: number;
    communitySurveysHosted: number;
    podiumFinishes: number;
  };
  badges: AdminUserPublicBadge[];
}

export async function getAdminUserPublicProfile(
  platformId: string,
  userId: string
): Promise<AdminUserPublicProfileSnapshot | null> {
  const userRow = (await db
    .prepare(`
      SELECT id, username, xp, level, created_at, bio, COALESCE(public_profile_enabled, 1) AS public_profile_enabled, featured_badge_key
      FROM platform_users
      WHERE platform_id = ? AND id = ?
      LIMIT 1
    `)
    .get(platformId, userId)) as
    | {
        id: string;
        username: string;
        xp: number;
        level: number;
        created_at: string;
        bio: string | null;
        public_profile_enabled: number;
        featured_badge_key: string | null;
      }
    | undefined;

  if (!userRow) return null;

  const sync = await syncUserBadges(platformId, userId);
  const levelProgress = await computeLevelStateForXp(platformId, Number(userRow.xp ?? 0));

  const hostedRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM internal_surveys
      WHERE platform_id = ?
        AND COALESCE(is_community, 0) = 1
        AND created_by = ?
        AND moderation_status = 'active'
        AND is_active = 1
    `)
    .get(platformId, userId)) as { cnt: number } | undefined;

  const podiumCountRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM leaderboard_podium_awards
      WHERE platform_id = ? AND user_id = ?
    `)
    .get(platformId, userId)) as { cnt: number } | undefined;

  const openReportsRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM profile_reports
      WHERE platform_id = ? AND reported_user_id = ? AND status = 'open'
    `)
    .get(platformId, userId)) as { cnt: number } | undefined;

  const badgeRows = (await db
    .prepare(`
      SELECT badge_key, tier, title, description, source_type, awarded_at,
             COALESCE(is_suppressed, 0) AS is_suppressed, suppressed_reason
      FROM user_badges
      WHERE platform_id = ? AND user_id = ?
      ORDER BY COALESCE(is_suppressed, 0) ASC, awarded_at DESC
    `)
    .all(platformId, userId)) as Array<{
    badge_key: string;
    tier: BadgeTier;
    title: string;
    description: string;
    source_type: BadgeSourceType;
    awarded_at: string;
    is_suppressed: number;
    suppressed_reason: string | null;
  }>;

  const refreshedUser = (await db
    .prepare(`SELECT featured_badge_key FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, userId)) as { featured_badge_key: string | null } | undefined;

  return {
    username: String(userRow.username),
    level: levelProgress.level,
    rankTitle: levelProgress.tierTitle || 'Member',
    memberSince: String(userRow.created_at),
    bio: userRow.bio ? String(userRow.bio) : null,
    publicProfileEnabled: Boolean(userRow.public_profile_enabled ?? 1),
    featuredBadgeKey: refreshedUser?.featured_badge_key ? String(refreshedUser.featured_badge_key) : null,
    topPercentileLabel: sync.topPercentileLabel,
    openReportsCount: Number(openReportsRow?.cnt ?? 0),
    stats: {
      surveysCompleted: sync.cleanSurveysCompleted,
      communitySurveysHosted: Number(hostedRow?.cnt ?? 0),
      podiumFinishes: Number(podiumCountRow?.cnt ?? 0),
    },
    badges: badgeRows.map((b) => ({
      badgeKey: String(b.badge_key),
      tier: b.tier,
      title: String(b.title),
      description: String(b.description),
      sourceType: b.source_type,
      awardedAt: String(b.awarded_at),
      isSuppressed: Boolean(b.is_suppressed),
      suppressedReason: b.suppressed_reason ? String(b.suppressed_reason) : null,
    })),
  };
}

export async function adminUpdateUserPublicProfile(params: {
  platformId: string;
  userId: string;
  staffId: string;
  publicProfileEnabled?: unknown;
  bio?: unknown;
  featuredBadgeKey?: unknown;
  revokeBadgeKeys?: unknown;
  suppressBadgeKeys?: unknown;
  unsuppressBadgeKeys?: unknown;
  grantBadgeKeys?: unknown;
  reason?: unknown;
}): Promise<AdminUserPublicProfileSnapshot> {
  const { platformId, userId, staffId } = params;
  const existing = (await db
    .prepare(`
      SELECT bio, COALESCE(public_profile_enabled, 1) AS public_profile_enabled, featured_badge_key
      FROM platform_users
      WHERE platform_id = ? AND id = ?
      LIMIT 1
    `)
    .get(platformId, userId)) as
    | { bio: string | null; public_profile_enabled: number; featured_badge_key: string | null }
    | undefined;

  if (!existing) {
    throw new PublicProfileError(404, 'USER_NOT_FOUND', 'User not found on this platform.');
  }

  let nextPublicEnabled = Boolean(existing.public_profile_enabled ?? 1);
  if (params.publicProfileEnabled !== undefined) {
    if (typeof params.publicProfileEnabled !== 'boolean') {
      throw new PublicProfileError(400, 'INVALID_PROFILE_VISIBILITY', 'publicProfileEnabled must be a boolean.');
    }
    nextPublicEnabled = params.publicProfileEnabled;
  }

  let nextBio: string | null = existing.bio ? String(existing.bio) : null;
  if (params.bio !== undefined) {
    if (params.bio === null) {
      nextBio = null;
    } else if (typeof params.bio === 'string') {
      const cleaned = params.bio.trim().replace(/\s+/g, ' ');
      if (cleaned.length > 160) {
        throw new PublicProfileError(400, 'BIO_TOO_LONG', 'Bio must be 160 characters or fewer.');
      }
      nextBio = cleaned.length === 0 ? null : cleaned;
    } else {
      throw new PublicProfileError(400, 'INVALID_BIO', 'Bio must be a string or null.');
    }
  }

  const reasonText = typeof params.reason === 'string' ? params.reason.trim().slice(0, 240) : '';
  const nowIso = new Date().toISOString();
  const revokedKeys: string[] = [];
  const suppressedKeys: string[] = [];
  const unsuppressedKeys: string[] = [];
  const grantedKeys: string[] = [];
  const platformCatalog = await getPlatformBadgeCatalog(platformId, { includeInactive: true });
  const catalogByKey = new Map(platformCatalog.map((d) => [d.badgeKey, d]));

  if (params.suppressBadgeKeys !== undefined) {
    if (!Array.isArray(params.suppressBadgeKeys)) {
      throw new PublicProfileError(400, 'INVALID_BADGE_LIST', 'suppressBadgeKeys must be an array of badge keys.');
    }
    for (const rawKey of params.suppressBadgeKeys) {
      if (typeof rawKey !== 'string') continue;
      const key = rawKey.trim();
      if (!key) continue;
      const existingBadge = (await db
        .prepare(`SELECT id FROM user_badges WHERE platform_id = ? AND user_id = ? AND badge_key = ? LIMIT 1`)
        .get(platformId, userId, key)) as { id: string } | undefined;
      if (existingBadge) {
        await db
          .prepare(`UPDATE user_badges SET is_suppressed = 1, suppressed_reason = ?, updated_at = ? WHERE id = ?`)
          .run(reasonText || 'Suppressed by staff', nowIso, existingBadge.id);
        suppressedKeys.push(key);
      } else {
        const def = catalogByKey.get(key);
        if (def) {
          await db
            .prepare(`
              INSERT INTO user_badges (
                id, platform_id, user_id, badge_key, tier, title, description, source_type,
                metadata_json, is_suppressed, suppressed_reason, awarded_at, updated_at
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', 1, ?, ?, ?)
              ON CONFLICT (platform_id, user_id, badge_key) DO UPDATE SET
                is_suppressed = 1,
                suppressed_reason = excluded.suppressed_reason,
                updated_at = excluded.updated_at
            `)
            .run(
              crypto.randomUUID(),
              platformId,
              userId,
              def.badgeKey,
              def.tier,
              def.title,
              def.description,
              def.sourceType,
              reasonText || 'Suppressed by staff',
              nowIso,
              nowIso
            );
          suppressedKeys.push(key);
        }
      }
    }
  }

  if (params.unsuppressBadgeKeys !== undefined) {
    if (!Array.isArray(params.unsuppressBadgeKeys)) {
      throw new PublicProfileError(400, 'INVALID_BADGE_LIST', 'unsuppressBadgeKeys must be an array of badge keys.');
    }
    for (const rawKey of params.unsuppressBadgeKeys) {
      if (typeof rawKey !== 'string') continue;
      const key = rawKey.trim();
      if (!key) continue;
      const upd = await db
        .prepare(`UPDATE user_badges SET is_suppressed = 0, suppressed_reason = NULL, updated_at = ? WHERE platform_id = ? AND user_id = ? AND badge_key = ?`)
        .run(nowIso, platformId, userId, key);
      if (upd.changes > 0) {
        unsuppressedKeys.push(key);
      }
    }
  }

  if (params.revokeBadgeKeys !== undefined) {
    if (!Array.isArray(params.revokeBadgeKeys)) {
      throw new PublicProfileError(400, 'INVALID_BADGE_LIST', 'revokeBadgeKeys must be an array of badge keys.');
    }
    for (const rawKey of params.revokeBadgeKeys) {
      if (typeof rawKey !== 'string') continue;
      const key = rawKey.trim();
      if (!key) continue;
      const row = (await db
        .prepare(`SELECT id, source_type FROM user_badges WHERE platform_id = ? AND user_id = ? AND badge_key = ? LIMIT 1`)
        .get(platformId, userId, key)) as { id: string; source_type: string } | undefined;
      if (!row) continue;
      if (row.source_type === 'streak' || row.source_type === 'percentile') {
        await db
          .prepare(`UPDATE user_badges SET is_suppressed = 1, suppressed_reason = ?, updated_at = ? WHERE id = ?`)
          .run(reasonText || 'Revoked & suppressed by staff', nowIso, row.id);
        suppressedKeys.push(key);
      } else {
        await db.prepare(`DELETE FROM user_badges WHERE id = ?`).run(row.id);
        revokedKeys.push(key);
      }
    }
  }

  if (params.grantBadgeKeys !== undefined) {
    if (!Array.isArray(params.grantBadgeKeys)) {
      throw new PublicProfileError(400, 'INVALID_BADGE_LIST', 'grantBadgeKeys must be an array of badge keys.');
    }
    for (const rawKey of params.grantBadgeKeys) {
      if (typeof rawKey !== 'string') continue;
      const key = normalizeBadgeKeySlug(rawKey);
      if (!key) continue;
      const def = catalogByKey.get(key);
      if (!def) continue;
      await db
        .prepare(`
          INSERT INTO user_badges (
            id, platform_id, user_id, badge_key, tier, title, description, source_type,
            metadata_json, is_suppressed, suppressed_reason, awarded_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)
          ON CONFLICT (platform_id, user_id, badge_key) DO UPDATE SET
            tier = excluded.tier,
            title = excluded.title,
            description = excluded.description,
            is_suppressed = 0,
            suppressed_reason = NULL,
            updated_at = excluded.updated_at
        `)
        .run(
          crypto.randomUUID(),
          platformId,
          userId,
          def.badgeKey,
          def.tier,
          def.title,
          def.description,
          def.sourceType,
          JSON.stringify({ grantedByStaff: staffId, reason: reasonText || null }),
          nowIso,
          nowIso
        );
      grantedKeys.push(key);
    }
  }

  let nextFeaturedBadgeKey: string | null = existing.featured_badge_key ? String(existing.featured_badge_key) : null;
  if (params.featuredBadgeKey !== undefined) {
    if (params.featuredBadgeKey === null || params.featuredBadgeKey === '') {
      nextFeaturedBadgeKey = null;
    } else if (typeof params.featuredBadgeKey === 'string') {
      const candidateKey = params.featuredBadgeKey.trim();
      const owns = await db
        .prepare(`
          SELECT 1 AS found FROM user_badges
          WHERE platform_id = ? AND user_id = ? AND badge_key = ? AND COALESCE(is_suppressed, 0) = 0
          LIMIT 1
        `)
        .get(platformId, userId, candidateKey);
      if (!owns) {
        throw new PublicProfileError(400, 'BADGE_NOT_EARNED', 'Cannot feature a revoked or suppressed badge.');
      }
      nextFeaturedBadgeKey = candidateKey;
    } else {
      throw new PublicProfileError(400, 'INVALID_BADGE', 'featuredBadgeKey must be a string or null.');
    }
  }

  if (
    nextFeaturedBadgeKey &&
    (revokedKeys.includes(nextFeaturedBadgeKey) || suppressedKeys.includes(nextFeaturedBadgeKey))
  ) {
    nextFeaturedBadgeKey = null;
  }

  await db
    .prepare(`
      UPDATE platform_users
      SET bio = ?,
          public_profile_enabled = ?,
          featured_badge_key = ?
      WHERE platform_id = ? AND id = ?
    `)
    .run(nextBio, nextPublicEnabled ? 1 : 0, nextFeaturedBadgeKey, platformId, userId);

  await writeAuditLog({
    actorType: 'staff',
    actorId: staffId,
    platformId,
    action: 'user.public_profile_moderate',
    targetType: 'platform_user',
    targetId: userId,
    diff: {
      before: {
        publicProfileEnabled: Boolean(existing.public_profile_enabled ?? 1),
        bio: existing.bio ? String(existing.bio) : null,
        featuredBadgeKey: existing.featured_badge_key ? String(existing.featured_badge_key) : null,
      },
      after: {
        publicProfileEnabled: nextPublicEnabled,
        bio: nextBio,
        featuredBadgeKey: nextFeaturedBadgeKey,
      },
      revokedBadgeKeys: revokedKeys,
      suppressedBadgeKeys: suppressedKeys,
      unsuppressedBadgeKeys: unsuppressedKeys,
      grantedBadgeKeys: grantedKeys,
      reason: reasonText || null,
    },
  });

  const updated = await getAdminUserPublicProfile(platformId, userId);
  if (!updated) {
    throw new PublicProfileError(404, 'USER_NOT_FOUND', 'User not found on this platform.');
  }
  return updated;
}

export type ProfileReportReason =
  | 'inappropriate_bio'
  | 'impersonation'
  | 'spam_scam'
  | 'harassment'
  | 'other';

const VALID_REPORT_REASONS: ReadonlySet<string> = new Set([
  'inappropriate_bio',
  'impersonation',
  'spam_scam',
  'harassment',
  'other',
]);

export async function createProfileReport(params: {
  platformId: string;
  targetUsername: string;
  reporterUserId: string;
  reason: unknown;
  details: unknown;
}): Promise<{ reportId: string; alreadyOpen: boolean }> {
  const cleanUsername = params.targetUsername.trim();
  const reason = typeof params.reason === 'string' ? params.reason.trim() : '';
  if (!VALID_REPORT_REASONS.has(reason)) {
    throw new PublicProfileError(400, 'INVALID_REPORT_REASON', 'Please select a valid report reason.');
  }
  const details = typeof params.details === 'string' ? params.details.trim().slice(0, 300) : '';

  const reporterElig = await evaluateSocialRewardEligibility(params.platformId, params.reporterUserId);
  if (
    !reporterElig.eligible &&
    (reporterElig.riskStatus === 'blocked' || reporterElig.reviewStatus === 'confirmed_blocked' || reporterElig.reviewStatus === 'pending_review')
  ) {
    throw new PublicProfileError(403, 'ACTION_NOT_PERMITTED', 'Your account is currently restricted from submitting reports.');
  }

  const target = (await db
    .prepare(`
      SELECT u.id, u.status, COALESCE(u.public_profile_enabled, 1) AS public_profile_enabled,
             COALESCE(r.risk_status, 'clear') AS risk_status,
             COALESCE(fc.review_status, 'none') AS review_status
      FROM platform_users u
      LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
      LEFT JOIN fraud_cases fc ON fc.platform_id = u.platform_id AND fc.user_id = u.id
      WHERE u.platform_id = ? AND LOWER(u.username) = LOWER(?)
      LIMIT 1
    `)
    .get(params.platformId, cleanUsername)) as
    | { id: string; status: string; public_profile_enabled: number; risk_status: string; review_status: string }
    | undefined;

  if (
    !target ||
    target.status !== 'active' ||
    !Boolean(target.public_profile_enabled ?? 1) ||
    target.risk_status === 'blocked' ||
    target.review_status === 'confirmed_blocked'
  ) {
    throw new PublicProfileError(
      404,
      'PROFILE_NOT_FOUND',
      "We couldn't find a public profile for that username — it may be set to private or unavailable."
    );
  }

  if (target.id === params.reporterUserId) {
    throw new PublicProfileError(400, 'CANNOT_REPORT_SELF', 'You cannot report your own profile.');
  }

  const existingOpen = (await db
    .prepare(`
      SELECT id FROM profile_reports
      WHERE platform_id = ? AND reported_user_id = ? AND reporter_user_id = ? AND status = 'open'
      LIMIT 1
    `)
    .get(params.platformId, target.id, params.reporterUserId)) as { id: string } | undefined;

  if (existingOpen) {
    return { reportId: String(existingOpen.id), alreadyOpen: true };
  }

  const id = crypto.randomUUID();
  await db
    .prepare(`
      INSERT INTO profile_reports (
        id, platform_id, reported_user_id, reporter_user_id, reason, details, status, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, 'open', ?)
    `)
    .run(id, params.platformId, target.id, params.reporterUserId, reason, details, new Date().toISOString());

  return { reportId: id, alreadyOpen: false };
}

export interface AdminProfileReportDto {
  id: string;
  reportedUserId: string;
  reportedUsername: string;
  reportedBio: string | null;
  reportedPublicEnabled: boolean;
  reporterUsername: string;
  reason: ProfileReportReason;
  details: string;
  status: 'open' | 'dismissed' | 'actioned';
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export async function listAdminProfileReports(
  platformId: string,
  statusFilter?: string
): Promise<AdminProfileReportDto[]> {
  const validStatus =
    statusFilter === 'open' || statusFilter === 'dismissed' || statusFilter === 'actioned'
      ? statusFilter
      : null;

  const sql = validStatus
    ? `
      SELECT pr.*, tu.username AS reported_username, tu.bio AS reported_bio,
             COALESCE(tu.public_profile_enabled, 1) AS reported_public_enabled,
             ru.username AS reporter_username
      FROM profile_reports pr
      INNER JOIN platform_users tu ON tu.id = pr.reported_user_id AND tu.platform_id = pr.platform_id
      INNER JOIN platform_users ru ON ru.id = pr.reporter_user_id AND ru.platform_id = pr.platform_id
      WHERE pr.platform_id = ? AND pr.status = ?
      ORDER BY pr.created_at DESC
      LIMIT 100
    `
    : `
      SELECT pr.*, tu.username AS reported_username, tu.bio AS reported_bio,
             COALESCE(tu.public_profile_enabled, 1) AS reported_public_enabled,
             ru.username AS reporter_username
      FROM profile_reports pr
      INNER JOIN platform_users tu ON tu.id = pr.reported_user_id AND tu.platform_id = pr.platform_id
      INNER JOIN platform_users ru ON ru.id = pr.reporter_user_id AND ru.platform_id = pr.platform_id
      WHERE pr.platform_id = ?
      ORDER BY CASE pr.status WHEN 'open' THEN 0 ELSE 1 END, pr.created_at DESC
      LIMIT 100
    `;

  const rows = (await (validStatus
    ? db.prepare(sql).all(platformId, validStatus)
    : db.prepare(sql).all(platformId))) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    reportedUserId: String(r.reported_user_id),
    reportedUsername: String(r.reported_username),
    reportedBio: r.reported_bio ? String(r.reported_bio) : null,
    reportedPublicEnabled: Boolean(r.reported_public_enabled ?? 1),
    reporterUsername: String(r.reporter_username),
    reason: String(r.reason) as ProfileReportReason,
    details: String(r.details ?? ''),
    status: String(r.status) as 'open' | 'dismissed' | 'actioned',
    resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
    resolvedBy: r.resolved_by ? String(r.resolved_by) : null,
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    createdAt: String(r.created_at),
  }));
}

export async function resolveAdminProfileReport(params: {
  platformId: string;
  reportId: string;
  staffId: string;
  action: unknown;
  note?: unknown;
}): Promise<{ id: string; status: 'dismissed' | 'actioned' }> {
  const action = typeof params.action === 'string' ? params.action.trim() : '';
  if (!['dismiss', 'clear_bio', 'hide_profile', 'hide_and_clear'].includes(action)) {
    throw new PublicProfileError(400, 'INVALID_ACTION', 'Invalid report resolution action.');
  }
  const note = typeof params.note === 'string' ? params.note.trim().slice(0, 240) : '';

  const report = (await db
    .prepare(`SELECT id, reported_user_id, status FROM profile_reports WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(params.platformId, params.reportId)) as
    | { id: string; reported_user_id: string; status: string }
    | undefined;

  if (!report) {
    throw new PublicProfileError(404, 'REPORT_NOT_FOUND', 'Profile report not found.');
  }

  const nowIso = new Date().toISOString();
  const nextStatus: 'dismissed' | 'actioned' = action === 'dismiss' ? 'dismissed' : 'actioned';

  if (action === 'clear_bio' || action === 'hide_and_clear') {
    await db
      .prepare(`UPDATE platform_users SET bio = NULL WHERE platform_id = ? AND id = ?`)
      .run(params.platformId, report.reported_user_id);
  }
  if (action === 'hide_profile' || action === 'hide_and_clear') {
    await db
      .prepare(`UPDATE platform_users SET public_profile_enabled = 0 WHERE platform_id = ? AND id = ?`)
      .run(params.platformId, report.reported_user_id);
  }

  await db
    .prepare(`
      UPDATE profile_reports
      SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = ?
      WHERE platform_id = ? AND id = ?
    `)
    .run(nextStatus, note || null, params.staffId, nowIso, params.platformId, params.reportId);

  await writeAuditLog({
    actorType: 'staff',
    actorId: params.staffId,
    platformId: params.platformId,
    action: 'user.profile_report_resolve',
    targetType: 'profile_report',
    targetId: params.reportId,
    diff: {
      reportedUserId: report.reported_user_id,
      resolutionAction: action,
      status: nextStatus,
      note: note || null,
    },
  });

  return { id: params.reportId, status: nextStatus };
}
