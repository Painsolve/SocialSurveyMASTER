import { db } from './db.ts';
import type {
  LoyaltyConfig,
  PerkCriterionDefinition,
  PerkCriterionEvaluated,
  PerkCriterionMetric,
  PerkCriterionScope,
  PerkEligibilityRules,
  PerkIconKey,
  PerkOptionDefinition,
  PerkType,
} from './types.ts';

const VALID_PERK_TYPES: PerkType[] = ['assignment', 'milestone', 'loyalty', 'simple', 'gift'];
const VALID_ICON_KEYS: PerkIconKey[] = ['target', 'calendar', 'zap', 'gift', 'trophy'];
const ARENA_METRICS: PerkCriterionMetric[] = [
  'arena_matches_played',
  'arena_matches_settled',
  'arena_unique_formats',
  'arena_wins',
  'arena_podium_finishes',
  'arena_prizes_won_p',
  'arena_xp_won',
  'arena_best_score',
  'arena_peak_multiplier',
  'arena_max_chain',
  'arena_tiles_cleared',
  'arena_move_accuracy_pct',
];

export function isArenaMetric(metric: PerkCriterionMetric | string): boolean {
  return (ARENA_METRICS as string[]).includes(metric);
}

const VALID_METRICS: PerkCriterionMetric[] = [
  'total_earned',
  'surveys_completed',
  'survey_screenouts',
  'perks_claimed',
  'referrals_count',
  'membership_days',
  'user_level',
  'chat_messages',
  'profile_completeness',
  ...ARENA_METRICS,
];

export function defaultIconForPerkType(type: PerkType): PerkIconKey {
  switch (type) {
    case 'assignment':
      return 'target';
    case 'milestone':
      return 'calendar';
    case 'simple':
      return 'zap';
    case 'loyalty':
      return 'trophy';
    default:
      return 'gift';
  }
}

export function criterionTypeForMetric(metric: PerkCriterionMetric): 'money' | 'time' | 'action' | 'count' {
  if (metric === 'total_earned' || metric === 'arena_prizes_won_p') return 'money';
  if (metric === 'membership_days') return 'time';
  if (
    metric === 'surveys_completed' ||
    metric === 'survey_screenouts' ||
    metric === 'arena_matches_played' ||
    metric === 'arena_matches_settled' ||
    metric === 'arena_wins' ||
    metric === 'arena_podium_finishes'
  ) {
    return 'action';
  }
  return 'count';
}

export function defaultUnitForMetric(metric: PerkCriterionMetric): string {
  if (metric === 'total_earned' || metric === 'arena_prizes_won_p') return 'P';
  if (metric === 'arena_xp_won') return 'XP';
  if (metric === 'membership_days') return 'Days';
  if (metric === 'profile_completeness' || metric === 'arena_move_accuracy_pct') return '%';
  if (metric === 'arena_peak_multiplier') return 'x';
  return '';
}

export function utcDateString(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export async function recordUserCheckin(platformId: string, userId: string): Promise<void> {
  const today = utcDateString();
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO user_checkins (platform_id, user_id, checkin_date, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (platform_id, user_id, checkin_date) DO NOTHING
  `).run(platformId, userId, today, now);
}

function inferMetricFromLegacyCriterion(raw: Record<string, unknown>): PerkCriterionMetric {
  if (typeof raw.metric === 'string' && VALID_METRICS.includes(raw.metric as PerkCriterionMetric)) {
    return raw.metric as PerkCriterionMetric;
  }
  const type = String(raw.type ?? '');
  const label = String(raw.label ?? '').toLowerCase();
  if (type === 'money' || label.includes('earn')) return 'total_earned';
  if (type === 'time' || label.includes('member') || label.includes('day')) return 'membership_days';
  if (label.includes('refer')) return 'referrals_count';
  if (label.includes('level')) return 'user_level';
  if (label.includes('perk')) return 'perks_claimed';
  if (label.includes('chat')) return 'chat_messages';
  return 'surveys_completed';
}

export interface NormalizedPerkPayload {
  type: PerkType;
  title: string;
  description: string;
  iconKey: PerkIconKey;
  reward: number;
  exp: number;
  dropTableKey: string | null;
  dropCount: number;
  badgeKey: string | null;
  isGlobalSlot: boolean;
  criteria: PerkCriterionDefinition[] | LoyaltyConfig;
  options: PerkOptionDefinition[];
  eligibilityRules: PerkEligibilityRules;
  startsAt: string | null;
  expiresAt: string | null;
  isActive: boolean;
}

export function validateAndNormalizePerkInput(
  rawBody: Record<string, unknown>,
  existing?: Record<string, unknown>
): { data: NormalizedPerkPayload } | { error: { code: string; message: string } } {
  const type = (rawBody.type !== undefined ? String(rawBody.type) : String(existing?.type ?? '')) as PerkType;
  if (!VALID_PERK_TYPES.includes(type)) {
    return { error: { code: 'INVALID_PERK_TYPE', message: 'Perk type must be gift, simple, assignment, milestone, or loyalty.' } };
  }

  const title = rawBody.title !== undefined ? String(rawBody.title).trim() : String(existing?.title ?? '').trim();
  const description =
    rawBody.description !== undefined ? String(rawBody.description).trim() : String(existing?.description ?? '').trim();

  if (!title || title.length > 80 || !description || description.length > 240) {
    return {
      error: {
        code: 'INVALID_PERK_TEXT',
        message: 'Title (1-80 chars) and description (1-240 chars) are required.',
      },
    };
  }

  const rawIcon = rawBody.iconKey !== undefined ? String(rawBody.iconKey) : String(existing?.icon_key ?? defaultIconForPerkType(type));
  const iconKey: PerkIconKey = VALID_ICON_KEYS.includes(rawIcon as PerkIconKey)
    ? (rawIcon as PerkIconKey)
    : defaultIconForPerkType(type);

  const reward = rawBody.reward !== undefined ? Math.trunc(Number(rawBody.reward)) : Number(existing?.reward ?? 0);
  const exp = rawBody.exp !== undefined ? Math.trunc(Number(rawBody.exp)) : Number(existing?.exp ?? 0);
  const rawDropCount = rawBody.dropCount !== undefined ? Math.trunc(Number(rawBody.dropCount)) : Number(existing?.drop_count ?? 0);

  if (!Number.isFinite(reward) || reward < 0 || !Number.isFinite(exp) || exp < 0) {
    return { error: { code: 'INVALID_PERK_REWARD', message: 'Reward and XP must be non-negative integers.' } };
  }
  if (!Number.isFinite(rawDropCount) || rawDropCount < 0 || rawDropCount > 5) {
    return { error: { code: 'INVALID_PERK_DROP_COUNT', message: 'Mystery Chest quantity must be between 0 and 5.' } };
  }
  const dropCount = rawDropCount;
  const rawTableKey =
    rawBody.dropTableKey !== undefined
      ? rawBody.dropTableKey
        ? String(rawBody.dropTableKey).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48)
        : ''
      : existing?.drop_table_key
        ? String(existing.drop_table_key).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48)
        : '';
  const dropTableKey = dropCount > 0 ? rawTableKey || 'default' : null;
  const rawBadgeKey =
    rawBody.badgeKey !== undefined
      ? rawBody.badgeKey
        ? String(rawBody.badgeKey).trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 48)
        : ''
      : existing?.badge_key
        ? String(existing.badge_key).trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 48)
        : '';
  const badgeKey = rawBadgeKey.length >= 2 ? rawBadgeKey : null;

  const isGlobalSlot =
    rawBody.isGlobalSlot !== undefined ? Boolean(rawBody.isGlobalSlot) : Boolean(existing?.is_global_slot);
  const isActive = rawBody.isActive !== undefined ? Boolean(rawBody.isActive) : existing ? Boolean(existing.is_active) : true;

  const startsAtRaw =
    rawBody.startsAt !== undefined
      ? rawBody.startsAt
        ? String(rawBody.startsAt)
        : null
      : existing?.starts_at
        ? String(existing.starts_at)
        : new Date().toISOString();

  const expiresAtRaw =
    rawBody.expiresAt !== undefined
      ? rawBody.expiresAt
        ? String(rawBody.expiresAt)
        : null
      : existing?.expires_at
        ? String(existing.expires_at)
        : null;

  let startsAt: string | null = null;
  if (startsAtRaw) {
    const parsedStart = new Date(startsAtRaw);
    if (Number.isNaN(parsedStart.getTime())) {
      return { error: { code: 'INVALID_STARTS_AT', message: 'Start date/time is invalid.' } };
    }
    startsAt = parsedStart.toISOString();
  }

  let expiresAt: string | null = null;
  if (expiresAtRaw) {
    const parsedExp = new Date(expiresAtRaw);
    if (Number.isNaN(parsedExp.getTime())) {
      return { error: { code: 'INVALID_EXPIRES_AT', message: 'Expiry date/time is invalid.' } };
    }
    if (startsAt && parsedExp.getTime() <= new Date(startsAt).getTime()) {
      return { error: { code: 'INVALID_DATE_RANGE', message: 'Expiry time must be after the start time.' } };
    }
    expiresAt = parsedExp.toISOString();
  }

  // Eligibility rules (applies to any type, primarily minLevel)
  const existingRules = existing?.eligibility_rules
    ? (JSON.parse(String(existing.eligibility_rules)) as PerkEligibilityRules)
    : {};
  const rawRules = (rawBody.eligibilityRules ?? existingRules) as Record<string, unknown>;
  const eligibilityRules: PerkEligibilityRules = {};
  if (rawRules && rawRules.minLevel !== undefined && rawRules.minLevel !== null && rawRules.minLevel !== '') {
    const minLevel = Math.trunc(Number(rawRules.minLevel));
    if (!Number.isFinite(minLevel) || minLevel < 1) {
      return { error: { code: 'INVALID_MIN_LEVEL', message: 'Minimum level must be 1 or higher.' } };
    }
    if (minLevel > 1) {
      eligibilityRules.minLevel = minLevel;
    }
  }

  // Type-specific normalization & validation
  let criteria: PerkCriterionDefinition[] | LoyaltyConfig = [];
  let options: PerkOptionDefinition[] = [];

  if (type === 'assignment' || type === 'milestone') {
    const rawCriteriaInput =
      rawBody.criteria !== undefined
        ? rawBody.criteria
        : existing?.criteria
          ? JSON.parse(String(existing.criteria))
          : [];

    if (!Array.isArray(rawCriteriaInput) || rawCriteriaInput.length === 0) {
      return {
        error: {
          code: 'CRITERIA_REQUIRED',
          message: `${type === 'assignment' ? 'Assignments' : 'Milestones'} require at least one completion requirement.`,
        },
      };
    }

    const defaultScope: PerkCriterionScope = type === 'assignment' ? 'since_perk_start' : 'lifetime';
    const normalizedList: PerkCriterionDefinition[] = [];

    for (const item of rawCriteriaInput.slice(0, 6)) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const metric = inferMetricFromLegacyCriterion(obj);
      const rawTarget = Number(obj.target);
      const target =
        metric === 'arena_peak_multiplier'
          ? Math.round(rawTarget * 100) / 100
          : Math.trunc(rawTarget);
      const label = String(obj.label ?? '').trim();
      const scope: PerkCriterionScope =
        obj.scope === 'lifetime' || obj.scope === 'since_perk_start' ? obj.scope : defaultScope;
      const unit = obj.unit !== undefined ? String(obj.unit).trim() : defaultUnitForMetric(metric);
      const requireCleanReplay = isArenaMetric(metric) ? Boolean(obj.requireCleanReplay) : false;

      if (!label || !Number.isFinite(target) || target <= 0) {
        return {
          error: {
            code: 'INVALID_CRITERION',
            message: 'Every requirement must have a label and a target greater than 0.',
          },
        };
      }

      if (metric === 'arena_move_accuracy_pct' && target > 100) {
        return {
          error: {
            code: 'INVALID_CRITERION',
            message: 'Move accuracy target must be between 1% and 100%.',
          },
        };
      }

      normalizedList.push({
        type: criterionTypeForMetric(metric),
        metric,
        scope,
        target,
        label,
        ...(unit ? { unit } : {}),
        ...(requireCleanReplay ? { requireCleanReplay: true } : {}),
      });
    }

    if (normalizedList.length === 0) {
      return {
        error: {
          code: 'CRITERIA_REQUIRED',
          message: 'At least one valid requirement is required.',
        },
      };
    }

    criteria = normalizedList;
  } else if (type === 'loyalty') {
    const existingLoyalty = existing?.criteria ? JSON.parse(String(existing.criteria)) : {};
    const rawLoyalty = (rawBody.loyaltyConfig ?? rawBody.criteria ?? existingLoyalty) as Record<string, unknown>;
    const targetDays = Math.trunc(Number(rawLoyalty?.targetDays ?? 7));
    const mode =
      rawLoyalty?.mode === 'total_active_days' || rawLoyalty?.mode === 'consecutive_streak'
        ? rawLoyalty.mode
        : 'consecutive_streak';

    if (!Number.isFinite(targetDays) || targetDays < 1 || targetDays > 30) {
      return {
        error: {
          code: 'INVALID_LOYALTY_DAYS',
          message: 'Loyalty target days must be between 1 and 30.',
        },
      };
    }

    const label =
      typeof rawLoyalty?.label === 'string' && rawLoyalty.label.trim()
        ? rawLoyalty.label.trim()
        : `${targetDays}-Day ${mode === 'consecutive_streak' ? 'Login Streak' : 'Active Days'}`;

    criteria = { targetDays, mode, label };
  } else if (type === 'simple') {
    const rawOptions =
      rawBody.options !== undefined
        ? rawBody.options
        : existing?.options
          ? JSON.parse(String(existing.options))
          : [];

    if (Array.isArray(rawOptions)) {
      options = rawOptions
        .map((o, idx) => {
          const obj = (o ?? {}) as Record<string, unknown>;
          const label = String(obj.label ?? '').trim();
          const value = String(obj.value ?? label)
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '_')
            .replace(/^_+|_+$/g, '');
          if (!label) return null;
          return {
            id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `opt_${idx + 1}`,
            label,
            value: value || `opt_${idx + 1}`,
          };
        })
        .filter((x): x is PerkOptionDefinition => Boolean(x))
        .slice(0, 8);
    }
  }

  return {
    data: {
      type,
      title,
      description,
      iconKey,
      reward,
      exp,
      dropTableKey,
      dropCount,
      badgeKey,
      isGlobalSlot,
      criteria,
      options,
      eligibilityRules,
      startsAt,
      expiresAt,
      isActive,
    },
  };
}

function computeConsecutiveStreak(datesAsc: string[]): number {
  if (datesAsc.length === 0) return 0;
  const dateSet = new Set(datesAsc);
  const today = utcDateString();
  const yesterday = utcDateString(new Date(Date.now() - 86400000));

  let cursor = dateSet.has(today) ? today : dateSet.has(yesterday) ? yesterday : null;
  if (!cursor) return 0;

  let streak = 0;
  let cursorMs = Date.parse(`${cursor}T00:00:00.000Z`);
  while (dateSet.has(new Date(cursorMs).toISOString().slice(0, 10))) {
    streak += 1;
    cursorMs -= 86400000;
  }
  return streak;
}

interface VerifiedArenaMissionEntry {
  entryId: string;
  status: string;
  format: string;
  finalRank: number | null;
  prizeAwardedP: number;
  xpAwarded: number;
  serverScore: number | null;
  peakMultiplier: number;
  maxChain: number;
  totalClearedTiles: number;
  accuracyPct: number | null;
}

function safeParseJsonArray(raw: unknown): unknown[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeParseJsonObj(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function loadEligibleArenaEntriesForMission(
  platformId: string,
  userId: string,
  sinceIso: string | null,
  requireCleanReplay: boolean
): Promise<VerifiedArenaMissionEntry[]> {
  const rows = (
    sinceIso
      ? await db
          .prepare(`
            SELECT
              e.id, e.status, e.final_rank, e.prize_awarded_p,
              COALESCE(e.xp_awarded, 0) AS xp_awarded,
              e.server_score, e.tie_breaker_primary,
              m.format
            FROM arena_entries e
            JOIN arena_tournaments t ON t.id = e.tournament_id
            JOIN arena_modes m ON m.id = t.mode_id
            WHERE e.platform_id = ? AND e.user_id = ? AND e.status != 'refunded' AND e.created_at >= ?
            ORDER BY e.created_at ASC
          `)
          .all(platformId, userId, sinceIso)
      : await db
          .prepare(`
            SELECT
              e.id, e.status, e.final_rank, e.prize_awarded_p,
              COALESCE(e.xp_awarded, 0) AS xp_awarded,
              e.server_score, e.tie_breaker_primary,
              m.format
            FROM arena_entries e
            JOIN arena_tournaments t ON t.id = e.tournament_id
            JOIN arena_modes m ON m.id = t.mode_id
            WHERE e.platform_id = ? AND e.user_id = ? AND e.status != 'refunded'
            ORDER BY e.created_at ASC
          `)
          .all(platformId, userId)
  ) as Array<Record<string, unknown>>;

  if (rows.length === 0) return [];

  const replayRows = (await db
    .prepare(`
      SELECT entry_id, review_status, score_mismatch, anti_cheat_flags_json, replay_summary_json, created_at
      FROM arena_replays
      WHERE platform_id = ? AND user_id = ?
      ORDER BY created_at DESC
    `)
    .all(platformId, userId)) as Array<Record<string, unknown>>;

  // Keep only the latest replay row per entry so multiple records never double-count
  const latestReplayByEntry = new Map<string, Record<string, unknown>>();
  for (const rp of replayRows) {
    const eid = String(rp.entry_id);
    if (!latestReplayByEntry.has(eid)) {
      latestReplayByEntry.set(eid, rp);
    }
  }

  const eligible: VerifiedArenaMissionEntry[] = [];
  for (const r of rows) {
    const entryId = String(r.id);
    const rp = latestReplayByEntry.get(entryId);
    const reviewStatus = rp ? String(rp.review_status ?? 'clean') : null;

    // Always exclude held or voided runs from mission progress
    if (reviewStatus === 'held_for_staff' || reviewStatus === 'staff_voided') {
      continue;
    }

    // Optional Fair Play Lock: exclude mismatched or anti-cheat flagged runs unless staff approved
    if (requireCleanReplay && rp && reviewStatus !== 'staff_approved') {
      const hasMismatch = Number(rp.score_mismatch ?? 0) === 1;
      const flags = safeParseJsonArray(rp.anti_cheat_flags_json);
      if (hasMismatch || flags.length > 0) {
        continue;
      }
    }

    const summary = rp ? safeParseJsonObj(rp.replay_summary_json) : {};
    const peakMultRaw = Number(summary.peakMultiplier ?? r.tie_breaker_primary ?? 0);
    const peakMultiplier = Number.isFinite(peakMultRaw) && peakMultRaw > 0 ? Math.round(peakMultRaw * 100) / 100 : 0;
    const maxChainRaw = Number(summary.maxChain ?? 0);
    const maxChain = Number.isFinite(maxChainRaw) && maxChainRaw > 0 ? Math.trunc(maxChainRaw) : 0;
    const clearedRaw = Number(summary.totalClearedTiles ?? 0);
    const totalClearedTiles = Number.isFinite(clearedRaw) && clearedRaw > 0 ? Math.trunc(clearedRaw) : 0;
    const totalMoves = Number(summary.totalMoves ?? 0);
    const validMoves = Number(summary.validMoves ?? 0);
    const accuracyPct =
      Number.isFinite(totalMoves) && totalMoves > 0
        ? Math.min(100, Math.max(0, Math.round((Math.max(0, validMoves) / totalMoves) * 100)))
        : null;

    eligible.push({
      entryId,
      status: String(r.status),
      format: String(r.format ?? 'solo'),
      finalRank: r.final_rank !== null && r.final_rank !== undefined ? Number(r.final_rank) : null,
      prizeAwardedP: Number(r.prize_awarded_p ?? 0),
      xpAwarded: Number(r.xp_awarded ?? 0),
      serverScore: r.server_score !== null && r.server_score !== undefined ? Number(r.server_score) : null,
      peakMultiplier,
      maxChain,
      totalClearedTiles,
      accuracyPct,
    });
  }

  return eligible;
}

async function measureCriterionMetric(
  platformId: string,
  user: { id: string; level: number; created_at: string },
  metric: PerkCriterionMetric,
  scope: PerkCriterionScope,
  perkStartsAt: string | null,
  requireCleanReplay = false
): Promise<number> {
  const sinceIso = scope === 'since_perk_start' && perkStartsAt ? perkStartsAt : null;

  if (isArenaMetric(metric)) {
    const entries = await loadEligibleArenaEntriesForMission(platformId, user.id, sinceIso, requireCleanReplay);
    switch (metric) {
      case 'arena_matches_played':
        return entries.length;
      case 'arena_matches_settled':
        return entries.filter((e) => e.status === 'settled').length;
      case 'arena_unique_formats':
        return new Set(entries.map((e) => e.format)).size;
      case 'arena_wins':
        return entries.filter((e) => e.status === 'settled' && (e.prizeAwardedP > 0 || e.xpAwarded > 0)).length;
      case 'arena_podium_finishes':
        return entries.filter((e) => e.status === 'settled' && e.finalRank !== null && e.finalRank >= 1 && e.finalRank <= 3).length;
      case 'arena_prizes_won_p':
        return entries.reduce((sum, e) => sum + (e.status === 'settled' ? e.prizeAwardedP : 0), 0);
      case 'arena_xp_won':
        return entries.reduce((sum, e) => sum + (e.status === 'settled' ? e.xpAwarded : 0), 0);
      case 'arena_best_score':
        return entries.reduce((best, e) => (e.serverScore !== null && e.serverScore > best ? e.serverScore : best), 0);
      case 'arena_peak_multiplier':
        return entries.reduce((best, e) => (e.peakMultiplier > best ? e.peakMultiplier : best), 0);
      case 'arena_max_chain':
        return entries.reduce((best, e) => (e.maxChain > best ? e.maxChain : best), 0);
      case 'arena_tiles_cleared':
        return entries.reduce((sum, e) => sum + e.totalClearedTiles, 0);
      case 'arena_move_accuracy_pct':
        return entries.reduce((best, e) => (e.accuracyPct !== null && e.accuracyPct > best ? e.accuracyPct : best), 0);
      default:
        return 0;
    }
  }

  switch (metric) {
    case 'total_earned': {
      const row = (
        sinceIso
          ? await db
              .prepare(`
                SELECT COALESCE(SUM(amount), 0) AS total
                FROM ledger_transactions
                WHERE platform_id = ? AND user_id = ? AND amount > 0
                  AND tx_type IN ('survey_credit', 'perk_credit', 'referral_bonus', 'arena_win', 'arena_prize', 'admin_adjust')
                  AND created_at >= ?
              `)
              .get(platformId, user.id, sinceIso)
          : await db
              .prepare(`
                SELECT COALESCE(SUM(amount), 0) AS total
                FROM ledger_transactions
                WHERE platform_id = ? AND user_id = ? AND amount > 0
                  AND tx_type IN ('survey_credit', 'perk_credit', 'referral_bonus', 'arena_win', 'arena_prize', 'admin_adjust')
              `)
              .get(platformId, user.id)
      ) as { total: number };
      return Number(row?.total ?? 0);
    }

    case 'surveys_completed': {
      const row = (
        sinceIso
          ? await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM ledger_transactions
                WHERE platform_id = ? AND user_id = ? AND tx_type = 'survey_credit' AND created_at >= ?
              `)
              .get(platformId, user.id, sinceIso)
          : await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM ledger_transactions
                WHERE platform_id = ? AND user_id = ? AND tx_type = 'survey_credit'
              `)
              .get(platformId, user.id)
      ) as { count: number };
      return Number(row?.count ?? 0);
    }

    case 'survey_screenouts': {
      const row = (
        sinceIso
          ? await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM internal_survey_completions
                WHERE platform_id = ? AND user_id = ? AND outcome = 'screened_out' AND created_at >= ?
              `)
              .get(platformId, user.id, sinceIso)
          : await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM internal_survey_completions
                WHERE platform_id = ? AND user_id = ? AND outcome = 'screened_out'
              `)
              .get(platformId, user.id)
      ) as { count: number };
      return Number(row?.count ?? 0);
    }

    case 'perks_claimed': {
      const row = (
        sinceIso
          ? await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM ledger_transactions
                WHERE platform_id = ? AND user_id = ? AND tx_type = 'perk_credit' AND created_at >= ?
              `)
              .get(platformId, user.id, sinceIso)
          : await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM ledger_transactions
                WHERE platform_id = ? AND user_id = ? AND tx_type = 'perk_credit'
              `)
              .get(platformId, user.id)
      ) as { count: number };
      return Number(row?.count ?? 0);
    }

    case 'referrals_count': {
      const row = (
        sinceIso
          ? await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM platform_users
                WHERE platform_id = ? AND referred_by = ? AND created_at >= ?
              `)
              .get(platformId, user.id, sinceIso)
          : await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM platform_users
                WHERE platform_id = ? AND referred_by = ?
              `)
              .get(platformId, user.id)
      ) as { count: number };
      return Number(row?.count ?? 0);
    }

    case 'membership_days': {
      const userCreatedMs = new Date(user.created_at).getTime();
      const baseMs = sinceIso ? Math.max(userCreatedMs, new Date(sinceIso).getTime()) : userCreatedMs;
      return Math.max(0, Math.floor((Date.now() - baseMs) / 86400000));
    }

    case 'user_level':
      return Number(user.level ?? 1);

    case 'chat_messages': {
      const row = (
        sinceIso
          ? await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM chat_messages
                WHERE platform_id = ? AND user_id = ? AND is_deleted = 0 AND created_at >= ?
              `)
              .get(platformId, user.id, sinceIso)
          : await db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM chat_messages
                WHERE platform_id = ? AND user_id = ? AND is_deleted = 0
              `)
              .get(platformId, user.id)
      ) as { count: number };
      return Number(row?.count ?? 0);
    }

    case 'profile_completeness': {
      const row = (await db
        .prepare(`SELECT profile_completeness_pct FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, user.id)) as { profile_completeness_pct: number } | undefined;
      return Number(row?.profile_completeness_pct ?? 0);
    }

    default:
      return 0;
  }
}

export interface EvaluatedPerk {
  id: string;
  slug: string;
  type: PerkType;
  title: string;
  description: string;
  iconKey: string;
  reward: number;
  exp: number;
  dropTableKey: string | null;
  dropCount: number;
  badgeKey: string | null;
  isGlobal: boolean;
  isClaimable: boolean;
  meetsEligibility: boolean;
  progressPct: number;
  lockReason?: string;
  startsAt?: string;
  expiresAt?: string;
  criteria?: PerkCriterionEvaluated[];
  stamps?: boolean[];
  label?: string;
  loyaltyConfig?: LoyaltyConfig;
  options?: PerkOptionDefinition[];
  eligibilityRules?: PerkEligibilityRules;
}

export async function evaluatePerkForUser(
  platformId: string,
  user: { id: string; level: number; created_at: string },
  p: Record<string, unknown>
): Promise<EvaluatedPerk> {
  const type = String(p.type) as PerkType;
  const parsedCriteria = JSON.parse(String(p.criteria ?? '[]'));
  const parsedOptions = JSON.parse(String(p.options ?? '[]')) as PerkOptionDefinition[];
  const eligibilityRules = JSON.parse(String(p.eligibility_rules ?? '{}')) as PerkEligibilityRules;
  const startsAt = p.starts_at ? String(p.starts_at) : null;
  const expiresAt = p.expires_at ? String(p.expires_at) : undefined;
  const dropCount = Math.max(0, Math.min(5, Math.floor(Number(p.drop_count ?? 0) || 0)));
  const dropTableKey = dropCount > 0 ? (p.drop_table_key ? String(p.drop_table_key) : 'default') : null;
  const badgeKey = p.badge_key ? String(p.badge_key) : null;

  const minLevel = Number(eligibilityRules?.minLevel ?? 1);
  const meetsEligibility = user.level >= minLevel;
  let lockReason: string | undefined = !meetsEligibility ? `Requires Level ${minLevel}` : undefined;

  if (type === 'assignment' || type === 'milestone') {
    const rawList = Array.isArray(parsedCriteria) ? (parsedCriteria as Array<Record<string, unknown>>) : [];
    const defaultScope: PerkCriterionScope = type === 'assignment' ? 'since_perk_start' : 'lifetime';

    const evaluatedCriteria: PerkCriterionEvaluated[] = await Promise.all(
      rawList.map(async (raw) => {
        const metric = inferMetricFromLegacyCriterion(raw);
        const scope: PerkCriterionScope =
          raw.scope === 'lifetime' || raw.scope === 'since_perk_start' ? raw.scope : defaultScope;
        const target = Math.max(metric === 'arena_peak_multiplier' ? 0.1 : 1, Number(raw.target ?? 1));
        const requireCleanReplay = isArenaMetric(metric) ? Boolean(raw.requireCleanReplay) : false;
        const measured = await measureCriterionMetric(platformId, user, metric, scope, startsAt, requireCleanReplay);
        const unit = raw.unit ? String(raw.unit) : defaultUnitForMetric(metric) || undefined;

        return {
          type: criterionTypeForMetric(metric),
          metric,
          scope,
          target,
          label: String(raw.label ?? metric),
          ...(unit ? { unit } : {}),
          ...(requireCleanReplay ? { requireCleanReplay: true } : {}),
          current: Math.min(measured, target),
          completed: measured >= target,
        };
      })
    );

    const allCompleted = evaluatedCriteria.length > 0 && evaluatedCriteria.every((c) => c.completed);
    const progressPct =
      evaluatedCriteria.length === 0
        ? 0
        : Math.round(
            (evaluatedCriteria.reduce((acc, c) => acc + Math.min(1, c.current / c.target), 0) /
              evaluatedCriteria.length) *
              100
          );

    const isClaimable = meetsEligibility && allCompleted;
    if (meetsEligibility && !allCompleted && !lockReason) {
      lockReason = `Complete all requirements (${progressPct}%)`;
    }

    return {
      id: String(p.id),
      slug: String(p.slug),
      type,
      title: String(p.title),
      description: String(p.description),
      iconKey: String(p.icon_key),
      reward: Number(p.reward),
      exp: Number(p.exp),
      dropTableKey,
      dropCount,
      badgeKey,
      isGlobal: Boolean(p.is_global_slot),
      isClaimable,
      meetsEligibility,
      progressPct,
      lockReason,
      startsAt: startsAt ?? undefined,
      expiresAt,
      criteria: evaluatedCriteria,
      eligibilityRules,
    };
  }

  if (type === 'loyalty') {
    const rawObj = !Array.isArray(parsedCriteria) && parsedCriteria ? (parsedCriteria as Record<string, unknown>) : {};
    const targetDays = Math.min(30, Math.max(1, Number(rawObj.targetDays ?? 7)));
    const mode: LoyaltyConfig['mode'] =
      rawObj.mode === 'total_active_days' ? 'total_active_days' : 'consecutive_streak';
    const sinceDate = startsAt ? startsAt.slice(0, 10) : null;

    const checkinRows = (
      sinceDate
        ? await db
            .prepare(`
              SELECT checkin_date
              FROM user_checkins
              WHERE platform_id = ? AND user_id = ? AND checkin_date >= ?
              ORDER BY checkin_date ASC
            `)
            .all(platformId, user.id, sinceDate)
        : await db
            .prepare(`
              SELECT checkin_date
              FROM user_checkins
              WHERE platform_id = ? AND user_id = ?
              ORDER BY checkin_date ASC
            `)
            .all(platformId, user.id)
    ) as Array<{ checkin_date: string }>;

    const datesAsc = checkinRows.map((r) => r.checkin_date);
    const activeDays =
      mode === 'total_active_days' ? datesAsc.length : computeConsecutiveStreak(datesAsc);

    const stamps = Array.from({ length: targetDays }, (_, idx) => idx < activeDays);
    const clampedDays = Math.min(activeDays, targetDays);
    const progressPct = Math.round((clampedDays / targetDays) * 100);
    const isClaimable = meetsEligibility && activeDays >= targetDays;
    if (meetsEligibility && !isClaimable && !lockReason) {
      lockReason = `${clampedDays} / ${targetDays} Days Active`;
    }

    const loyaltyConfig: LoyaltyConfig = {
      targetDays,
      mode,
      label: typeof rawObj.label === 'string' && rawObj.label.trim() ? rawObj.label.trim() : `${targetDays}-Day Login Streak`,
    };

    return {
      id: String(p.id),
      slug: String(p.slug),
      type,
      title: String(p.title),
      description: String(p.description),
      iconKey: String(p.icon_key),
      reward: Number(p.reward),
      exp: Number(p.exp),
      dropTableKey,
      dropCount,
      badgeKey,
      isGlobal: Boolean(p.is_global_slot),
      isClaimable,
      meetsEligibility,
      progressPct,
      lockReason,
      startsAt: startsAt ?? undefined,
      expiresAt,
      stamps,
      label: `${clampedDays} / ${targetDays} Days Active`,
      loyaltyConfig,
      eligibilityRules,
    };
  }

  // 'gift' or 'simple'
  const isClaimable = meetsEligibility;
  return {
    id: String(p.id),
    slug: String(p.slug),
    type,
    title: String(p.title),
    description: String(p.description),
    iconKey: String(p.icon_key),
    reward: Number(p.reward),
    exp: Number(p.exp),
    dropTableKey,
    dropCount,
    badgeKey,
    isGlobal: Boolean(p.is_global_slot),
    isClaimable,
    meetsEligibility,
    progressPct: isClaimable ? 100 : 0,
    lockReason,
    startsAt: startsAt ?? undefined,
    expiresAt,
    options: Array.isArray(parsedOptions) && parsedOptions.length > 0 ? parsedOptions : undefined,
    eligibilityRules,
  };
}
