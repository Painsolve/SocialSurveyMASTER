import crypto from 'node:crypto';
import type { Request } from 'express';
import { db } from './db.ts';
import {
  computeArenaEntrySplit,
  ensureDevTreasuryPrefill,
  holdArenaWagerFinance,
  refundArenaWagerFinance,
  settleArenaMatchFinance,
} from './finance.ts';
import { executeAtomicLedgerMutation } from './ledger.ts';
import { checkAndEmitArenaWinStreak } from './activityFeed.ts';
import { extractClientTelemetry } from './security.ts';
import { defaultMaintenanceMessage, getPlatformMaintenanceStateById } from './maintenance.ts';
import type {
  AdminArenaStudioSnapshot,
  ArenaBountyRule,
  ArenaEarlyCapBehavior,
  ArenaEngineType,
  ArenaEntryRecord,
  ArenaEntryStatus,
  ArenaEntryTier,
  ArenaExpiredPlayingPolicy,
  ArenaGame,
  ArenaGovernanceSettings,
  ArenaLeaderboardRoomMeta,
  ArenaLeaderboardRow,
  ArenaLegalDoc,
  ArenaLegalDocType,
  ArenaMilestoneTable,
  ArenaMode,
  ArenaModeFormat,
  ArenaPayoutRank,
  ArenaReplayRecord,
  ArenaReplayReviewStatus,
  ArenaSessionStateResponse,
  ArenaSessionSubmitResponse,
  ArenaSignificantTerms,
  ArenaSweepRoomOutcome,
  ArenaSweepSummary,
  ArenaTournament,
  ArenaTournamentStatus,
  ArenaUnderMinimumPolicy,
  ArenaUnderwriteSummary,
  TileBlitzMove,
  TileBlitzRules,
  UserArenaOverview,
} from './types.ts';
import {
  DEFAULT_TILE_BLITZ_RULES,
  TILE_BLITZ_ENGINE_VERSION,
  normalizeTileBlitzRules,
  replayTileBlitzMoves,
} from '../shared/tileBlitzEngine.ts';

const P_PER_GBP = 100;

export class ArenaCoreError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ArenaCoreError';
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_GOVERNANCE: ArenaGovernanceSettings = {
  globalKillSwitchPaused: false,
  minInputIntervalMs: 45,
  autoHoldAnomalies: true,
  autoSettleExpiredRooms: true,
  sweepIntervalSec: 30,
  extraGraceBufferSec: 0,
  expiredPlayingEntryPolicy: 'auto_submit_checkpoint',
  autoSettleAfterReplayReview: true,
};

interface DefaultGameSeed {
  slug: string;
  engineType: ArenaEngineType;
  title: string;
  subtitle: string;
  description: string;
  skillCategory: string;
  displaySettingKey: string;
  defaultRules: Record<string, unknown>;
  engineReady: boolean;
  engineVersion: string;
  sortOrder: number;
  defaultMode: {
    modeKey: string;
    title: string;
    format: ArenaModeFormat;
    minEntrants: number;
    maxEntrants: number;
    windowDurationSec: number;
    tieBreakerSummary: string;
    disconnectPolicySummary: string;
  };
}

const TILE_BLITZ_TIE_BREAKER_SUMMARY =
  '1) Highest peak speed multiplier; 2) Fastest elapsed time to final score; 3) Equal prize split.';
const TILE_BLITZ_DISCONNECT_SUMMARY =
  'Moves checkpoint continuously. On disconnect or early exit, your verified score achieved up to that moment is recorded.';

const DEFAULT_GAME_SEEDS: DefaultGameSeed[] = [
  {
    slug: 'tile-blitz',
    engineType: 'tile_blitz',
    title: 'Tile-Clearing Blitz',
    subtitle: 'Fixed-Seed Cascade Puzzle',
    description:
      'Clear and cascade matching tiles on a configurable deterministic board (up to 32x32, 5–20 colors) in Swipe or Tap mode under a speed multiplier clock.',
    skillCategory: 'Cascade Puzzle',
    displaySettingKey: 'feature.arena_tile_blitz',
    defaultRules: { ...DEFAULT_TILE_BLITZ_RULES },
    engineReady: true,
    engineVersion: TILE_BLITZ_ENGINE_VERSION,
    sortOrder: 1,
    defaultMode: {
      modeKey: 'async_bracket_10',
      title: '6h Skill Bracket (2–20 Players)',
      format: 'async_leaderboard',
      minEntrants: 2,
      maxEntrants: 20,
      windowDurationSec: 21600,
      tieBreakerSummary: TILE_BLITZ_TIE_BREAKER_SUMMARY,
      disconnectPolicySummary: TILE_BLITZ_DISCONNECT_SUMMARY,
    },
  },
  {
    slug: 'grid-recall',
    engineType: 'grid_recall',
    title: 'Grid Recall',
    subtitle: 'Sequence Memory Matrix',
    description:
      'Memorize and accurately repeat escalating server-delivered tile sequences under time and precision scoring.',
    skillCategory: 'Sequence Memory',
    displaySettingKey: 'feature.arena_grid_recall',
    defaultRules: {
      gridDimension: 4,
      maxRounds: 12,
      strikesAllowed: 3,
      flashDurationMsFloor: 220,
    },
    engineReady: false,
    engineVersion: '0.1.0',
    sortOrder: 2,
    defaultMode: {
      modeKey: 'duel_1v1_async',
      title: '1v1 Async Seeded Duel',
      format: 'duel_1v1_async',
      minEntrants: 2,
      maxEntrants: 2,
      windowDurationSec: 14400,
      tieBreakerSummary: 'Tie-breaker order will be finalized during the Grid Recall game deep dive.',
      disconnectPolicySummary: 'Disconnect handling will be finalized during the Grid Recall game deep dive.',
    },
  },
  {
    slug: 'circuit-rush',
    engineType: 'circuit_rush',
    title: 'Circuit Rush',
    subtitle: 'Spatial Pathing & Par Optimization',
    description:
      'Rotate circuit nodes across pre-validated deterministic puzzles to complete clean paths within Par moves.',
    skillCategory: 'Spatial Logic',
    displaySettingKey: 'feature.arena_circuit_rush',
    defaultRules: {
      puzzlesPerRun: 5,
      gridDimension: 5,
      durationSec: 120,
    },
    engineReady: false,
    engineVersion: '0.1.0',
    sortOrder: 3,
    defaultMode: {
      modeKey: 'lobby_10_player',
      title: 'Flexible 2–10 Player Bracket',
      format: 'lobby_flexible',
      minEntrants: 2,
      maxEntrants: 10,
      windowDurationSec: 21600,
      tieBreakerSummary: 'Tie-breaker order will be finalized during the Circuit Rush game deep dive.',
      disconnectPolicySummary: 'Disconnect handling will be finalized during the Circuit Rush game deep dive.',
    },
  },
  {
    slug: 'combo-duel',
    engineType: 'combo_duel',
    title: '1v1 Tactical Combo Duel',
    subtitle: 'Simultaneous Turn Stamina Tactics',
    description:
      'Deterministic head-to-head tactical combat where stamina economy, counters, and move prediction decide the victor.',
    skillCategory: 'Tactical Strategy',
    displaySettingKey: 'feature.arena_combo_duel',
    defaultRules: {
      startingHp: 100,
      startingStamina: 100,
      turnWindowSec: 12,
      maxRounds: 15,
    },
    engineReady: false,
    engineVersion: '0.1.0',
    sortOrder: 4,
    defaultMode: {
      modeKey: 'duel_1v1_live',
      title: '1v1 Tactical Match',
      format: 'duel_1v1_live',
      minEntrants: 2,
      maxEntrants: 2,
      windowDurationSec: 1800,
      tieBreakerSummary: 'Tie-breaker order will be finalized during the Tactical Combo Duel game deep dive.',
      disconnectPolicySummary: 'Disconnect handling will be finalized during the Tactical Combo Duel game deep dive.',
    },
  },
];

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeExpiredPlayingPolicy(raw: unknown, fallback: ArenaExpiredPlayingPolicy): ArenaExpiredPlayingPolicy {
  return raw === 'forfeit' ? 'forfeit' : raw === 'auto_submit_checkpoint' ? 'auto_submit_checkpoint' : fallback;
}

export async function getArenaGovernance(platformId: string): Promise<ArenaGovernanceSettings> {
  const row = (await db
    .prepare(`SELECT value FROM platform_configs WHERE platform_id = ? AND key = 'arena_governance'`)
    .get(platformId)) as { value: string } | undefined;

  if (!row) return { ...DEFAULT_GOVERNANCE };
  const parsed = safeParseJson<Partial<ArenaGovernanceSettings>>(row.value, {});
  return {
    globalKillSwitchPaused: Boolean(parsed.globalKillSwitchPaused ?? DEFAULT_GOVERNANCE.globalKillSwitchPaused),
    minInputIntervalMs: Math.max(15, Math.min(500, Math.trunc(Number(parsed.minInputIntervalMs ?? DEFAULT_GOVERNANCE.minInputIntervalMs)))),
    autoHoldAnomalies: parsed.autoHoldAnomalies !== undefined ? Boolean(parsed.autoHoldAnomalies) : DEFAULT_GOVERNANCE.autoHoldAnomalies,
    autoSettleExpiredRooms:
      parsed.autoSettleExpiredRooms !== undefined
        ? Boolean(parsed.autoSettleExpiredRooms)
        : DEFAULT_GOVERNANCE.autoSettleExpiredRooms,
    sweepIntervalSec: Math.max(
      10,
      Math.min(300, Math.trunc(Number(parsed.sweepIntervalSec ?? DEFAULT_GOVERNANCE.sweepIntervalSec)))
    ),
    extraGraceBufferSec: Math.max(
      0,
      Math.min(3600, Math.trunc(Number(parsed.extraGraceBufferSec ?? DEFAULT_GOVERNANCE.extraGraceBufferSec)))
    ),
    expiredPlayingEntryPolicy: normalizeExpiredPlayingPolicy(
      parsed.expiredPlayingEntryPolicy,
      DEFAULT_GOVERNANCE.expiredPlayingEntryPolicy
    ),
    autoSettleAfterReplayReview:
      parsed.autoSettleAfterReplayReview !== undefined
        ? Boolean(parsed.autoSettleAfterReplayReview)
        : DEFAULT_GOVERNANCE.autoSettleAfterReplayReview,
  };
}

export async function saveArenaGovernance(
  platformId: string,
  patch: Partial<ArenaGovernanceSettings>,
  staffId: string
): Promise<ArenaGovernanceSettings> {
  const current = await getArenaGovernance(platformId);
  const next: ArenaGovernanceSettings = {
    globalKillSwitchPaused:
      patch.globalKillSwitchPaused !== undefined ? Boolean(patch.globalKillSwitchPaused) : current.globalKillSwitchPaused,
    minInputIntervalMs:
      patch.minInputIntervalMs !== undefined
        ? Math.max(15, Math.min(500, Math.trunc(Number(patch.minInputIntervalMs))))
        : current.minInputIntervalMs,
    autoHoldAnomalies:
      patch.autoHoldAnomalies !== undefined ? Boolean(patch.autoHoldAnomalies) : current.autoHoldAnomalies,
    autoSettleExpiredRooms:
      patch.autoSettleExpiredRooms !== undefined ? Boolean(patch.autoSettleExpiredRooms) : current.autoSettleExpiredRooms,
    sweepIntervalSec:
      patch.sweepIntervalSec !== undefined
        ? Math.max(10, Math.min(300, Math.trunc(Number(patch.sweepIntervalSec))))
        : current.sweepIntervalSec,
    extraGraceBufferSec:
      patch.extraGraceBufferSec !== undefined
        ? Math.max(0, Math.min(3600, Math.trunc(Number(patch.extraGraceBufferSec))))
        : current.extraGraceBufferSec,
    expiredPlayingEntryPolicy:
      patch.expiredPlayingEntryPolicy !== undefined
        ? normalizeExpiredPlayingPolicy(patch.expiredPlayingEntryPolicy, current.expiredPlayingEntryPolicy)
        : current.expiredPlayingEntryPolicy,
    autoSettleAfterReplayReview:
      patch.autoSettleAfterReplayReview !== undefined
        ? Boolean(patch.autoSettleAfterReplayReview)
        : current.autoSettleAfterReplayReview,
  };

  await db.prepare(`
    INSERT INTO platform_configs (platform_id, key, value, updated_by, updated_at)
    VALUES (?, 'arena_governance', ?, ?, ?)
    ON CONFLICT(platform_id, key) DO UPDATE SET
      value = excluded.value,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(platformId, JSON.stringify(next), staffId, new Date().toISOString());

  return next;
}

export async function ensureArenaDefaults(platformId: string): Promise<void> {
  await ensureDevTreasuryPrefill(platformId);
  const now = new Date().toISOString();

  // Seed 4 deterministic game slots (engine_ready = 0 until deepened in Phase 4B+)
  const existingGamesCount = (await db
    .prepare(`SELECT COUNT(*) AS count FROM arena_games WHERE platform_id = ?`)
    .get(platformId)) as { count: number | string };

  if (Number(existingGamesCount?.count ?? 0) === 0) {
    const insertGame = db.prepare(`
      INSERT INTO arena_games (
        id, platform_id, slug, engine_type, title, subtitle, description, skill_category,
        display_setting_key, default_rules_json, engine_ready, engine_version, is_active, kill_switch_paused,
        sort_order, updated_by, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, NULL, ?)
      ON CONFLICT (platform_id, slug) DO NOTHING
    `);

    const insertMode = db.prepare(`
      INSERT INTO arena_modes (
        id, platform_id, game_id, mode_key, title, format, min_entrants, max_entrants,
        matchmaking_timeout_sec, post_min_start_window_sec, lobby_expiry_ttl_sec, window_duration_sec,
        early_cap_behavior, under_minimum_policy, settlement_buffer_sec, auto_spawn_enabled,
        target_open_rooms, max_entries_per_user_bracket, daily_user_entry_cap, rule_overrides_json,
        tie_breaker_summary, disconnect_policy_summary, is_active, kill_switch_paused, updated_by, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 60, 15, 900, ?, 'wait_for_deadline', 'auto_refund_cancel', 120, 0, 1, 1, 20, '{}', ?, ?, 1, 0, NULL, ?)
      ON CONFLICT (platform_id, game_id, mode_key) DO NOTHING
    `);

    const insertTier = db.prepare(`
      INSERT INTO arena_entry_tiers (
        id, platform_id, mode_id, tier_label, entry_fee_p, platform_fee_bps,
        base_payouts_json, milestone_tables_json, bounties_json,
        min_collected_prize_p, max_guaranteed_liability_p, allow_arena_subsidy,
        is_active, kill_switch_paused, updated_by, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, 0, 1, 0, NULL, ?)
      ON CONFLICT (id) DO NOTHING
    `);

    for (const seed of DEFAULT_GAME_SEEDS) {
      const gameId = crypto.randomUUID();
      await insertGame.run(
        gameId,
        platformId,
        seed.slug,
        seed.engineType,
        seed.title,
        seed.subtitle,
        seed.description,
        seed.skillCategory,
        seed.displaySettingKey,
        JSON.stringify(seed.defaultRules),
        seed.engineReady ? 1 : 0,
        seed.engineVersion,
        seed.sortOrder,
        now
      );

      const modeId = crypto.randomUUID();
      await insertMode.run(
        modeId,
        platformId,
        gameId,
        seed.defaultMode.modeKey,
        seed.defaultMode.title,
        seed.defaultMode.format,
        seed.defaultMode.minEntrants,
        seed.defaultMode.maxEntrants,
        seed.defaultMode.windowDurationSec,
        seed.defaultMode.tieBreakerSummary,
        seed.defaultMode.disconnectPolicySummary,
        now
      );

      // Default balanced 100 P starter tier (95 P prize share + 5 P platform fee = 100 P, base winner prize 190 P = 2 * 95 P)
      const split = computeArenaEntrySplit(100, 500);
      const basePrize = split.pa * seed.defaultMode.minEntrants;
      await insertTier.run(
        crypto.randomUUID(),
        platformId,
        modeId,
        'Standard 100 P',
        split.px,
        500,
        JSON.stringify([{ rank: 1, prizeP: basePrize }]),
        basePrize,
        basePrize,
        now
      );
    }
  } else {
    // Ensure Tile-Clearing Blitz v1.0.0 is enabled and normalized on pre-existing seeded databases
    const tileGame = (await db
      .prepare(`SELECT id, engine_ready, engine_version, default_rules_json, description FROM arena_games WHERE platform_id = ? AND engine_type = 'tile_blitz'`)
      .get(platformId)) as
      | { id: string; engine_ready: number; engine_version?: string; default_rules_json: string; description: string }
      | undefined;

    if (tileGame) {
      const existingRules = safeParseJson<Record<string, unknown>>(tileGame.default_rules_json, {});
      const normalizedRules = normalizeTileBlitzRules(existingRules);
      const nextRulesJson = JSON.stringify(normalizedRules);
      const shouldUpdateDesc = tileGame.description.includes('deterministic 8x8 seeded board');
      const nextDesc = shouldUpdateDesc ? DEFAULT_GAME_SEEDS[0].description : tileGame.description;

      if (
        !tileGame.engine_ready ||
        !tileGame.engine_version ||
        tileGame.default_rules_json !== nextRulesJson ||
        shouldUpdateDesc
      ) {
        await db.prepare(`
          UPDATE arena_games
          SET engine_ready = 1,
              engine_version = ?,
              default_rules_json = ?,
              description = ?
          WHERE id = ? AND platform_id = ?
        `).run(
          tileGame.engine_version && tileGame.engine_version !== '0.1.0'
            ? tileGame.engine_version
            : TILE_BLITZ_ENGINE_VERSION,
          nextRulesJson,
          nextDesc,
          tileGame.id,
          platformId
        );
      }

      // Normalize placeholder policy copy & forbid live format on existing Tile-Clearing Blitz modes
      await db.prepare(`
        UPDATE arena_modes
        SET format = CASE WHEN format IN ('duel_1v1_live', 'live_elimination') THEN 'async_leaderboard' ELSE format END,
            tie_breaker_summary = CASE
              WHEN tie_breaker_summary LIKE '%will be finalized%' OR tie_breaker_summary = '' THEN ?
              ELSE tie_breaker_summary
            END,
            disconnect_policy_summary = CASE
              WHEN disconnect_policy_summary LIKE '%will be finalized%' OR disconnect_policy_summary = '' THEN ?
              ELSE disconnect_policy_summary
            END
        WHERE platform_id = ? AND game_id = ?
      `).run(TILE_BLITZ_TIE_BREAKER_SUMMARY, TILE_BLITZ_DISCONNECT_SUMMARY, platformId, tileGame.id);
    }
  }

  // Seed baseline compliance legal documents if platform has none
  const existingDocsCount = (await db
    .prepare(`SELECT COUNT(*) AS count FROM arena_legal_docs WHERE platform_id = ?`)
    .get(platformId)) as { count: number | string };

  if (Number(existingDocsCount?.count ?? 0) === 0) {
    const insertDoc = db.prepare(`
      INSERT INTO arena_legal_docs (
        id, platform_id, doc_type, game_id, version, title, body_markdown,
        significant_terms_overrides_json, require_reconsent, is_published, published_by, published_at, created_at
      )
      VALUES (?, ?, ?, NULL, 1, ?, ?, '{}', 1, 1, NULL, ?, ?)
    `);

    await insertDoc.run(
      crypto.randomUUID(),
      platformId,
      'master_terms',
      'Challenge Arena Master Competition Terms',
      [
        '### 1. Deterministic Skill Competitions Only',
        'All Challenge Arena events are deterministic games of skill. Outcomes depend exclusively on player skill, logic, memory, or strategy using identical fixed-seed conditions or validated puzzle sets. No element of chance or random prize draws applies.',
        '',
        '### 2. Transparent Entry & Platform Fees',
        'Every paid competition clearly itemizes the total Entry Fee in Points (P) before joining, split into the Prize Pool Share and the fixed Platform Service Fee.',
        '',
        '### 3. Guaranteed Fixed Prizes & Automatic Refunds',
        'Published prize tables are guaranteed from pre-funded Arena liquidity prior to competition settlement. If minimum entrant thresholds are not reached before registration closes, or if a verified technical fault occurs, 100% of the total Entry Fee (including the Platform Service Fee) is automatically returned to your account balance.',
        '',
        '### 4. Fair Play & Server Replay Verification',
        'Client scores are never trusted directly. Every run submits a deterministic input log that is replayed and verified server-side. Automated input tools, macro timing, multi-accounting, or collusion result in voided entries and compliance review.',
      ].join('\n'),
      now,
      now
    );

    await insertDoc.run(
      crypto.randomUUID(),
      platformId,
      'eula',
      'Challenge Arena Fair Play & Software Licence (EULA)',
      [
        '### Fair Play Licence',
        'Access to Challenge Arena interfaces is licensed strictly for single-account human gameplay through the official web client.',
        '',
        '### Prohibited Conduct',
        '- Reverse-engineering, memory inspection, or automated input injection.',
        '- Sharing accounts or coordinating scores across multiple accounts.',
        '- Exploiting timing anomalies; flagged submissions enter manual Replay Verification prior to settlement.',
      ].join('\n'),
      now,
      now
    );

    await insertDoc.run(
      crypto.randomUUID(),
      platformId,
      'privacy_policy',
      'Challenge Arena Competition Telemetry & Privacy Notice',
      [
        '### Telemetry Collected During Competitions',
        'To maintain fair play and verify results, the server logs deterministic input sequences, timestamps, and session integrity signals alongside published competition leaderboards (showing your public username, verified score, and prize awarded).',
      ].join('\n'),
      now,
      now
    );
  } else {
    // Strip any legacy GBP reference from seeded master_terms documents
    await db.prepare(`
      UPDATE arena_legal_docs
      SET body_markdown = REPLACE(body_markdown, ' (100 P = £1.00 equivalent)', '')
      WHERE platform_id = ? AND doc_type = 'master_terms' AND body_markdown LIKE '%£1.00%'
    `).run(platformId);
  }
}

export function normalizeBasePayouts(raw: unknown): ArenaPayoutRank[] {
  if (!Array.isArray(raw)) return [];
  const clean: ArenaPayoutRank[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rank = Math.trunc(Number(rec.rank));
    const rawPrizeP = Number(rec.prizeP ?? 0);
    const rawPrizeXp = Number(rec.prizeXp ?? 0);
    const prizeP = Number.isFinite(rawPrizeP) ? Math.max(0, Math.trunc(rawPrizeP)) : 0;
    const prizeXp = Number.isFinite(rawPrizeXp) ? Math.max(0, Math.trunc(rawPrizeXp)) : 0;
    const rawBadge =
      typeof rec.badgeKey === 'string'
        ? rec.badgeKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 48)
        : '';
    const badgeKey = rawBadge.length >= 2 ? rawBadge : undefined;
    if (Number.isFinite(rank) && rank >= 1 && (prizeP > 0 || prizeXp > 0 || Boolean(badgeKey))) {
      clean.push({
        rank,
        prizeP,
        ...(prizeXp > 0 ? { prizeXp } : {}),
        ...(badgeKey ? { badgeKey } : {}),
      });
    }
  }
  return clean.sort((a, b) => a.rank - b.rank);
}

export function normalizeMilestones(raw: unknown): ArenaMilestoneTable[] {
  if (!Array.isArray(raw)) return [];
  const clean: ArenaMilestoneTable[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const minEntrants = Math.trunc(Number(rec.minEntrants));
    const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : `Tier ${minEntrants}+`;
    const payouts = normalizeBasePayouts(rec.payouts);
    if (Number.isFinite(minEntrants) && minEntrants >= 1 && payouts.length > 0) {
      clean.push({ minEntrants, label, payouts });
    }
  }
  return clean.sort((a, b) => a.minEntrants - b.minEntrants);
}

export function normalizeBounties(raw: unknown): ArenaBountyRule[] {
  if (!Array.isArray(raw)) return [];
  const clean: ArenaBountyRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const bonusP = Math.trunc(Number(rec.bonusP));
    const triggerMinEntrants = Math.max(1, Math.trunc(Number(rec.triggerMinEntrants ?? 1)));
    const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : 'Skill Bounty';
    const metric = typeof rec.metric === 'string' && rec.metric.trim() ? rec.metric.trim() : 'top_performance';
    if (Number.isFinite(bonusP) && bonusP > 0) {
      clean.push({
        id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : crypto.randomUUID(),
        title,
        triggerMinEntrants,
        bonusP,
        metric,
      });
    }
  }
  return clean;
}

export async function getCurrentArenaPoolBalance(platformId: string): Promise<number> {
  await ensureDevTreasuryPrefill(platformId);
  const row = (await db
    .prepare(`SELECT arena_pool_p FROM platform_treasury WHERE platform_id = ?`)
    .get(platformId)) as { arena_pool_p: number } | undefined;
  return Number(row?.arena_pool_p ?? 0);
}

export function computeTierUnderwriteSummary(params: {
  entryFeeP: number;
  platformFeeBps: number;
  minEntrants: number;
  maxEntrants: number;
  basePayouts: ArenaPayoutRank[];
  milestoneTables: ArenaMilestoneTable[];
  bounties: ArenaBountyRule[];
  allowArenaSubsidy: boolean;
  currentArenaPoolP: number;
}): ArenaUnderwriteSummary {
  const entryFeeP = Math.trunc(params.entryFeeP);
  const platformFeeBps = Math.max(0, Math.min(5000, Math.trunc(params.platformFeeBps)));
  const minEntrants = Math.max(1, Math.trunc(params.minEntrants));
  const maxEntrants = Math.max(minEntrants, Math.trunc(params.maxEntrants));

  const { px, pa, pb } = computeArenaEntrySplit(entryFeeP, platformFeeBps);
  const minCollectedPrizeP = minEntrants * pa;
  const maxCollectedPrizeP = maxEntrants * pa;

  const baseGuaranteedTotalP = params.basePayouts.reduce((sum, p) => sum + p.prizeP, 0);
  const milestoneMaxP = params.milestoneTables.reduce((maxVal, tbl) => {
    const sumTbl = tbl.payouts.reduce((s, p) => s + p.prizeP, 0);
    return Math.max(maxVal, sumTbl);
  }, 0);
  const bountiesMaxP = params.bounties.reduce((sum, b) => sum + b.bonusP, 0);

  const baseGuaranteedTotalXp = params.basePayouts.reduce(
    (sum, p) => sum + Math.max(0, Math.trunc(Number(p.prizeXp ?? 0))),
    0
  );
  const milestoneMaxXp = params.milestoneTables.reduce((maxVal, tbl) => {
    const sumTbl = tbl.payouts.reduce((s, p) => s + Math.max(0, Math.trunc(Number(p.prizeXp ?? 0))), 0);
    return Math.max(maxVal, sumTbl);
  }, 0);
  const maxGuaranteedTotalXp = Math.max(baseGuaranteedTotalXp, milestoneMaxXp);

  const maxGuaranteedLiabilityP = Math.max(baseGuaranteedTotalP, milestoneMaxP) + bountiesMaxP;
  const worstCaseShortfallP = Math.max(0, baseGuaranteedTotalP - minCollectedPrizeP);
  const isLossMakingAtMin = baseGuaranteedTotalP > minCollectedPrizeP;
  const currentArenaPoolP = Number(params.currentArenaPoolP ?? 0);
  const arenaCoversMaxGuaranteed = currentArenaPoolP >= maxGuaranteedLiabilityP;
  const arenaCoversShortfall = currentArenaPoolP >= worstCaseShortfallP;

  let validationError: string | null = null;
  if (entryFeeP < 1) {
    validationError = 'Paid entry tiers must be at least 1 P (0 P practice tiers are not enabled in Arena Core).';
  } else if (params.basePayouts.length === 0 || (baseGuaranteedTotalP <= 0 && baseGuaranteedTotalXp <= 0)) {
    validationError = 'Add at least one guaranteed reward rank (P or XP) in the Base Payout Table.';
  } else if (isLossMakingAtMin && !params.allowArenaSubsidy) {
    validationError = `Base guaranteed prizes (P${baseGuaranteedTotalP}) exceed minimum entrant prize pool (P${minCollectedPrizeP}). Enable "Platform Sponsored" to underwrite this tier.`;
  } else if (params.allowArenaSubsidy && !arenaCoversShortfall) {
    validationError = `Arena budget pool (P${currentArenaPoolP}) is below the worst-case sponsorship shortfall (P${worstCaseShortfallP}). Transfer funds into the Arena pool first.`;
  }

  return {
    entryFeeP: px,
    prizeShareP: pa,
    feeShareP: pb,
    platformFeeBps,
    minEntrants,
    maxEntrants,
    minCollectedPrizeP,
    maxCollectedPrizeP,
    baseGuaranteedTotalP,
    maxGuaranteedLiabilityP,
    baseGuaranteedTotalXp,
    maxGuaranteedTotalXp,
    worstCaseShortfallP,
    isLossMakingAtMin,
    allowArenaSubsidy: Boolean(params.allowArenaSubsidy),
    currentArenaPoolP,
    arenaCoversMaxGuaranteed,
    arenaCoversShortfall,
    valid: validationError === null,
    validationError,
  };
}

function mapGameRow(r: Record<string, unknown>): ArenaGame {
  return {
    id: String(r.id),
    platformId: String(r.platform_id),
    slug: String(r.slug),
    engineType: String(r.engine_type) as ArenaEngineType,
    title: String(r.title),
    subtitle: String(r.subtitle ?? ''),
    description: String(r.description ?? ''),
    skillCategory: String(r.skill_category ?? ''),
    displaySettingKey: String(r.display_setting_key),
    defaultRules: safeParseJson<Record<string, unknown>>(r.default_rules_json, {}),
    engineReady: Boolean(r.engine_ready),
    engineVersion: String(r.engine_version || TILE_BLITZ_ENGINE_VERSION),
    isActive: Boolean(r.is_active),
    killSwitchPaused: Boolean(r.kill_switch_paused),
    sortOrder: Number(r.sort_order ?? 0),
    updatedBy: r.updated_by ? String(r.updated_by) : null,
    updatedAt: String(r.updated_at),
  };
}

function mapModeRow(r: Record<string, unknown>): ArenaMode {
  return {
    id: String(r.id),
    platformId: String(r.platform_id),
    gameId: String(r.game_id),
    modeKey: String(r.mode_key),
    title: String(r.title),
    format: String(r.format) as ArenaModeFormat,
    minEntrants: Number(r.min_entrants ?? 2),
    maxEntrants: Number(r.max_entrants ?? 2),
    matchmakingTimeoutSec: Number(r.matchmaking_timeout_sec ?? 60),
    postMinStartWindowSec: Number(r.post_min_start_window_sec ?? 15),
    lobbyExpiryTtlSec: Number(r.lobby_expiry_ttl_sec ?? 900),
    windowDurationSec: Number(r.window_duration_sec ?? 21600),
    earlyCapBehavior: String(r.early_cap_behavior ?? 'wait_for_deadline') as ArenaEarlyCapBehavior,
    underMinimumPolicy: String(r.under_minimum_policy ?? 'auto_refund_cancel') as ArenaUnderMinimumPolicy,
    settlementBufferSec: Number(r.settlement_buffer_sec ?? 120),
    autoSpawnEnabled: Boolean(r.auto_spawn_enabled),
    targetOpenRooms: Number(r.target_open_rooms ?? 1),
    maxEntriesPerUserBracket: Number(r.max_entries_per_user_bracket ?? 1),
    dailyUserEntryCap: Number(r.daily_user_entry_cap ?? 20),
    ruleOverrides: safeParseJson<Record<string, unknown>>(r.rule_overrides_json, {}),
    tieBreakerSummary: String(r.tie_breaker_summary ?? ''),
    disconnectPolicySummary: String(r.disconnect_policy_summary ?? ''),
    isActive: Boolean(r.is_active),
    killSwitchPaused: Boolean(r.kill_switch_paused),
    updatedBy: r.updated_by ? String(r.updated_by) : null,
    updatedAt: String(r.updated_at),
  };
}

function mapTierRow(
  r: Record<string, unknown>,
  mode?: ArenaMode,
  currentArenaPoolP?: number
): ArenaEntryTier {
  const entryFeeP = Number(r.entry_fee_p ?? 100);
  const platformFeeBps = Number(r.platform_fee_bps ?? 500);
  const split = computeArenaEntrySplit(entryFeeP, platformFeeBps);
  const basePayouts = normalizeBasePayouts(safeParseJson<unknown[]>(r.base_payouts_json, []));
  const milestoneTables = normalizeMilestones(safeParseJson<unknown[]>(r.milestone_tables_json, []));
  const bounties = normalizeBounties(safeParseJson<unknown[]>(r.bounties_json, []));
  const allowArenaSubsidy = Boolean(r.allow_arena_subsidy);

  const underwrite = mode
    ? computeTierUnderwriteSummary({
        entryFeeP,
        platformFeeBps,
        minEntrants: mode.minEntrants,
        maxEntrants: mode.maxEntrants,
        basePayouts,
        milestoneTables,
        bounties,
        allowArenaSubsidy,
        currentArenaPoolP: currentArenaPoolP ?? 0,
      })
    : undefined;

  return {
    id: String(r.id),
    platformId: String(r.platform_id),
    modeId: String(r.mode_id),
    tierLabel: String(r.tier_label),
    entryFeeP,
    platformFeeBps,
    prizeShareP: split.pa,
    feeShareP: split.pb,
    basePayouts,
    milestoneTables,
    bounties,
    minCollectedPrizeP: Number(r.min_collected_prize_p ?? 0),
    maxGuaranteedLiabilityP: Number(r.max_guaranteed_liability_p ?? 0),
    allowArenaSubsidy,
    isActive: Boolean(r.is_active),
    killSwitchPaused: Boolean(r.kill_switch_paused),
    updatedBy: r.updated_by ? String(r.updated_by) : null,
    updatedAt: String(r.updated_at),
    ...(underwrite ? { underwrite } : {}),
  };
}

function mapLegalDocRow(r: Record<string, unknown>): ArenaLegalDoc {
  return {
    id: String(r.id),
    platformId: String(r.platform_id),
    docType: String(r.doc_type) as ArenaLegalDocType,
    gameId: r.game_id ? String(r.game_id) : null,
    version: Number(r.version ?? 1),
    title: String(r.title),
    bodyMarkdown: String(r.body_markdown ?? ''),
    significantTermsOverrides: safeParseJson<Record<string, unknown>>(r.significant_terms_overrides_json, {}),
    requireReconsent: Boolean(r.require_reconsent),
    isPublished: Boolean(r.is_published),
    publishedBy: r.published_by ? String(r.published_by) : null,
    publishedAt: String(r.published_at),
    createdAt: String(r.created_at),
  };
}

function mapTournamentRow(r: Record<string, unknown>): ArenaTournament {
  const snapshot = safeParseJson<Record<string, unknown>>(r.snapshot_config_json, {});
  const tierSnap = (snapshot.tier ?? {}) as Record<string, unknown>;
  const gameSnap = (snapshot.game ?? {}) as Record<string, unknown>;
  const modeSnap = (snapshot.mode ?? {}) as Record<string, unknown>;
  const resolvedFormat =
    modeSnap.format !== undefined
      ? (String(modeSnap.format) as ArenaModeFormat)
      : r.mode_format !== undefined
        ? (String(r.mode_format) as ArenaModeFormat)
        : undefined;
  const resolvedModeTitle =
    typeof modeSnap.title === 'string' && modeSnap.title.trim()
      ? modeSnap.title
      : r.mode_title !== undefined
        ? String(r.mode_title)
        : undefined;
  const resolvedTierLabel =
    typeof tierSnap.tierLabel === 'string' && tierSnap.tierLabel.trim()
      ? tierSnap.tierLabel
      : r.tier_label !== undefined
        ? String(r.tier_label)
        : undefined;
  const resolvedTargetScore = Number(
    (modeSnap.ruleOverrides as Record<string, unknown> | undefined)?.targetScore ?? 0
  );
  return {
    id: String(r.id),
    platformId: String(r.platform_id),
    gameId: String(r.game_id),
    modeId: String(r.mode_id),
    tierId: String(r.tier_id),
    title: String(r.title ?? ''),
    status: String(r.status) as ArenaTournamentStatus,
    snapshotConfig: snapshot,
    entrantsCount: Number(r.entrants_count ?? 0),
    minEntrants: Number(r.min_entrants ?? 2),
    maxEntrants: Number(r.max_entrants ?? 2),
    opensAt: String(r.opens_at),
    countdownStartsAt: r.countdown_starts_at ? String(r.countdown_starts_at) : null,
    registrationClosesAt: r.registration_closes_at ? String(r.registration_closes_at) : null,
    submissionDeadlineAt: r.submission_deadline_at ? String(r.submission_deadline_at) : null,
    settledAt: r.settled_at ? String(r.settled_at) : null,
    totalHeldP: Number(r.total_held_p ?? 0),
    totalPrizesPaidP: Number(r.total_prizes_paid_p ?? 0),
    platformFeeSweptP: Number(r.platform_fee_swept_p ?? 0),
    arenaSubsidyUsedP: Number(r.arena_subsidy_used_p ?? 0),
    createdAt: String(r.created_at),
    ...(r.game_title !== undefined ? { gameTitle: String(r.game_title) } : {}),
    ...(r.engine_type !== undefined ? { engineType: String(r.engine_type) as ArenaEngineType } : {}),
    ...(r.engine_ready !== undefined ? { engineReady: Boolean(r.engine_ready) } : {}),
    ...(r.engine_version !== undefined
      ? { engineVersion: String(r.engine_version) }
      : gameSnap.engineVersion !== undefined
        ? { engineVersion: String(gameSnap.engineVersion) }
        : {}),
    ...(resolvedModeTitle !== undefined ? { modeTitle: resolvedModeTitle } : {}),
    ...(resolvedFormat ? { modeFormat: resolvedFormat } : {}),
    ...(resolvedTargetScore > 0 ? { targetScore: resolvedTargetScore } : {}),
    ...(resolvedTierLabel !== undefined ? { tierLabel: resolvedTierLabel } : {}),
    ...(tierSnap.entryFeeP !== undefined ? { entryFeeP: Number(tierSnap.entryFeeP) } : r.entry_fee_p !== undefined ? { entryFeeP: Number(r.entry_fee_p) } : {}),
    ...(tierSnap.prizeShareP !== undefined ? { prizeShareP: Number(tierSnap.prizeShareP) } : {}),
    ...(tierSnap.feeShareP !== undefined ? { feeShareP: Number(tierSnap.feeShareP) } : {}),
    ...(Array.isArray(tierSnap.basePayouts) ? { basePayouts: normalizeBasePayouts(tierSnap.basePayouts) } : {}),
    ...(Array.isArray(tierSnap.milestoneTables) ? { milestoneTables: normalizeMilestones(tierSnap.milestoneTables) } : {}),
    ...(Array.isArray(tierSnap.bounties) ? { bounties: normalizeBounties(tierSnap.bounties) } : {}),
  };
}

function mapEntryRow(r: Record<string, unknown>): ArenaEntryRecord {
  const snapshot =
    r.snapshot_config_json !== undefined
      ? safeParseJson<Record<string, unknown>>(r.snapshot_config_json, {})
      : null;
  const modeSnap = (snapshot?.mode ?? {}) as Record<string, unknown>;
  const tierSnap = (snapshot?.tier ?? {}) as Record<string, unknown>;
  const resolvedFormat =
    modeSnap.format !== undefined
      ? (String(modeSnap.format) as ArenaModeFormat)
      : r.mode_format !== undefined
        ? (String(r.mode_format) as ArenaModeFormat)
        : undefined;
  const resolvedModeTitle =
    typeof modeSnap.title === 'string' && modeSnap.title.trim()
      ? modeSnap.title
      : r.mode_title !== undefined
        ? String(r.mode_title)
        : undefined;
  const resolvedTierLabel =
    typeof tierSnap.tierLabel === 'string' && tierSnap.tierLabel.trim()
      ? tierSnap.tierLabel
      : r.tier_label !== undefined
        ? String(r.tier_label)
        : undefined;
  const resolvedTargetScore = Number(
    (modeSnap.ruleOverrides as Record<string, unknown> | undefined)?.targetScore ?? 0
  );
  return {
    id: String(r.id),
    tournamentId: String(r.tournament_id),
    platformId: String(r.platform_id),
    userId: String(r.user_id),
    ...(r.username !== undefined ? { username: String(r.username) } : {}),
    attemptNumber: Number(r.attempt_number ?? 1),
    entryFeeP: Number(r.entry_fee_p ?? 0),
    prizeShareP: Number(r.prize_share_p ?? 0),
    feeShareP: Number(r.fee_share_p ?? 0),
    holdLedgerId: r.hold_ledger_id ? String(r.hold_ledger_id) : null,
    settlementLedgerId: r.settlement_ledger_id ? String(r.settlement_ledger_id) : null,
    status: String(r.status) as ArenaEntryStatus,
    ...(r.engine_version !== undefined ? { engineVersion: String(r.engine_version) } : {}),
    serverScore: r.server_score !== null && r.server_score !== undefined ? Number(r.server_score) : null,
    tieBreakerPrimary:
      r.tie_breaker_primary !== null && r.tie_breaker_primary !== undefined ? Number(r.tie_breaker_primary) : null,
    tieBreakerSecondary:
      r.tie_breaker_secondary !== null && r.tie_breaker_secondary !== undefined ? Number(r.tie_breaker_secondary) : null,
    finalRank: r.final_rank !== null && r.final_rank !== undefined ? Number(r.final_rank) : null,
    prizeAwardedP: Number(r.prize_awarded_p ?? 0),
    xpAwarded: Number(r.xp_awarded ?? 0),
    startedAt: r.started_at ? String(r.started_at) : null,
    submittedAt: r.submitted_at ? String(r.submitted_at) : null,
    createdAt: String(r.created_at),
    ...(r.tournament_title !== undefined ? { tournamentTitle: String(r.tournament_title) } : {}),
    ...(r.tournament_status !== undefined ? { tournamentStatus: String(r.tournament_status) as ArenaTournamentStatus } : {}),
    ...(r.game_id !== undefined ? { gameId: String(r.game_id) } : {}),
    ...(r.game_title !== undefined ? { gameTitle: String(r.game_title) } : {}),
    ...(r.engine_type !== undefined ? { engineType: String(r.engine_type) as ArenaEngineType } : {}),
    ...(r.engine_ready !== undefined ? { engineReady: Boolean(r.engine_ready) } : {}),
    ...(r.mode_id !== undefined ? { modeId: String(r.mode_id) } : {}),
    ...(resolvedModeTitle !== undefined ? { modeTitle: resolvedModeTitle } : {}),
    ...(resolvedFormat ? { modeFormat: resolvedFormat } : {}),
    ...(resolvedTargetScore > 0 ? { targetScore: resolvedTargetScore } : {}),
    ...(r.tier_id !== undefined ? { tierId: String(r.tier_id) } : {}),
    ...(resolvedTierLabel !== undefined ? { tierLabel: resolvedTierLabel } : {}),
  };
}

function mapReplayRow(r: Record<string, unknown>, govMinIntervalMs = 45): ArenaReplayRecord {
  const engineType = r.engine_type !== undefined ? (String(r.engine_type) as ArenaEngineType) : undefined;
  const deterministicSeed = r.deterministic_seed ? String(r.deterministic_seed) : undefined;
  const snapCfg =
    r.snapshot_config_json !== undefined
      ? safeParseJson<Record<string, unknown>>(r.snapshot_config_json, {})
      : null;
  const resolvedRules =
    engineType === 'tile_blitz' && snapCfg
      ? resolveSnapshotTileBlitzRules(snapCfg, govMinIntervalMs)
      : undefined;

  return {
    id: String(r.id),
    entryId: String(r.entry_id),
    tournamentId: String(r.tournament_id),
    platformId: String(r.platform_id),
    userId: String(r.user_id),
    ...(r.username !== undefined ? { username: String(r.username) } : {}),
    ...(r.risk_score !== undefined ? { riskScore: Number(r.risk_score ?? 0) } : {}),
    ...(r.engine_version !== undefined ? { engineVersion: String(r.engine_version) } : {}),
    ...(engineType ? { engineType } : {}),
    ...(deterministicSeed ? { deterministicSeed } : {}),
    ...(resolvedRules ? { rules: resolvedRules } : {}),
    inputLog: safeParseJson<Array<Record<string, unknown>>>(r.input_log_json, []),
    replaySummary: safeParseJson<Record<string, unknown>>(r.replay_summary_json, {}),
    clientReportedScore: Number(r.client_reported_score ?? 0),
    serverReplayedScore: Number(r.server_replayed_score ?? 0),
    scoreMismatch: Boolean(r.score_mismatch),
    minInputIntervalMs: Number(r.min_input_interval_ms ?? 0),
    antiCheatFlags: safeParseJson<string[]>(r.anti_cheat_flags_json, []),
    reviewStatus: String(r.review_status) as ArenaReplayReviewStatus,
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewNote: String(r.review_note ?? ''),
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    createdAt: String(r.created_at),
    ...(r.tournament_title !== undefined ? { tournamentTitle: String(r.tournament_title) } : {}),
    ...(r.game_title !== undefined ? { gameTitle: String(r.game_title) } : {}),
    ...(r.entry_fee_p !== undefined ? { entryFeeP: Number(r.entry_fee_p ?? 0) } : {}),
  };
}

export async function getLatestPublishedLegalDocs(platformId: string, gameId?: string | null): Promise<ArenaLegalDoc[]> {
  const rows = (await db
    .prepare(`
      SELECT *
      FROM arena_legal_docs
      WHERE platform_id = ? AND is_published = 1
        AND (game_id IS NULL OR game_id = ?)
      ORDER BY version DESC, published_at DESC
    `)
    .all(platformId, gameId ?? '')) as Array<Record<string, unknown>>;

  const seen = new Map<string, ArenaLegalDoc>();
  for (const r of rows) {
    const doc = mapLegalDocRow(r);
    const key = `${doc.docType}:${doc.gameId ?? 'global'}`;
    if (!seen.has(key)) {
      seen.set(key, doc);
    }
  }
  return Array.from(seen.values());
}

export async function buildSignificantTerms(params: {
  platformId: string;
  currencySymbol: string;
  game: ArenaGame;
  mode: ArenaMode;
  tier: ArenaEntryTier;
  tournament?: ArenaTournament | null;
  userId?: string | null;
}): Promise<ArenaSignificantTerms> {
  const { platformId, currencySymbol, game, mode, tier, tournament, userId } = params;
  const feePct = Math.round((tier.platformFeeBps / 100) * 100) / 100;
  const baseTotal = tier.basePayouts.reduce((sum, p) => sum + p.prizeP, 0);

  const publishedDocs = await getLatestPublishedLegalDocs(platformId, game.id);
  const userAcceptedIds = new Set<string>();
  if (userId) {
    const accRows = (await db
      .prepare(`SELECT doc_id FROM arena_legal_acceptances WHERE platform_id = ? AND user_id = ?`)
      .all(platformId, userId)) as Array<{ doc_id: string }>;
    accRows.forEach((a) => userAcceptedIds.add(String(a.doc_id)));
  }

  const requiredDocs = publishedDocs
    .filter((d) => d.docType === 'master_terms' || (d.docType === 'game_rules' && d.gameId === game.id))
    .map((d) => ({
      docId: d.id,
      docType: d.docType,
      version: d.version,
      title: d.title,
      requireReconsent: d.requireReconsent,
      acceptedByUser: userAcceptedIds.has(d.id),
    }));

  const needsConsent = requiredDocs.some((d) => d.requireReconsent && !d.acceptedByUser);

  const targetScore = Math.max(0, Math.trunc(Number(mode.ruleOverrides?.targetScore ?? 0)));
  const isSolo = mode.format === 'solo_pve_ladder';
  const isDuel = mode.format === 'duel_1v1_live' || mode.format === 'duel_1v1_async';

  const refundPolicyText = isSolo
    ? `100% automatic full refund (${currencySymbol}${tier.entryFeeP} including platform service fee) if a verified technical fault occurs. Solo runs settle immediately on submission (no under-minimum cancellation); reward unlocks upon clearing${targetScore > 0 ? ` the ${targetScore.toLocaleString()} pts target score` : ' the run'}.`
    : isDuel
      ? mode.underMinimumPolicy === 'sponsor_and_settle'
        ? `No under-minimum cancellation: if no 1v1 challenger joins before the deadline, the match settles with ${baseTotal > 0 ? 'guaranteed fixed prizes' : 'fixed rewards'}. Verified technical faults still receive a 100% full refund (${currencySymbol}${tier.entryFeeP}).`
        : `100% automatic full refund (${currencySymbol}${tier.entryFeeP} including platform service fee) returned immediately if a 1v1 challenger does not join before the deadline or if a verified technical fault occurs.`
      : mode.underMinimumPolicy === 'auto_refund_cancel'
        ? `100% automatic full refund (${currencySymbol}${tier.entryFeeP} including platform service fee) returned immediately to your balance if minimum ${mode.minEntrants} entrants is not reached or if a verified technical fault occurs.`
        : `No under-minimum cancellation: ${baseTotal > 0 ? 'guaranteed fixed prizes still settle' : 'fixed rewards still settle'} even if fewer than ${mode.minEntrants} entrants join before the deadline; verified technical faults still receive a 100% full refund (${currencySymbol}${tier.entryFeeP}).`;

  const resolvedGameRules: Record<string, unknown> =
    game.engineType === 'tile_blitz'
      ? {
          ...normalizeTileBlitzRules(game.defaultRules, mode.ruleOverrides),
          ...(targetScore > 0 ? { targetScore } : {}),
        }
      : {
          ...(game.defaultRules ?? {}),
          ...(mode.ruleOverrides ?? {}),
          ...(targetScore > 0 ? { targetScore } : {}),
        };

  return {
    gameTitle: game.title,
    modeTitle: mode.title,
    modeFormat: mode.format,
    tierLabel: tier.tierLabel,
    currencySymbol,
    pPerGbp: P_PER_GBP,
    entryFeeP: tier.entryFeeP,
    prizeShareP: tier.prizeShareP,
    feeShareP: tier.feeShareP,
    platformFeePct: feePct,
    itemizedBreakdownText: `${currencySymbol}${tier.prizeShareP} Entry + ${currencySymbol}${tier.feeShareP} Fee = ${currencySymbol}${tier.entryFeeP}`,
    basePayouts: tier.basePayouts,
    milestoneTables: tier.milestoneTables,
    bounties: tier.bounties,
    guaranteedPrizeTotalP: baseTotal,
    minEntrants: mode.minEntrants,
    maxEntrants: mode.maxEntrants,
    registrationClosesAt: tournament?.registrationClosesAt ?? null,
    submissionDeadlineAt: tournament?.submissionDeadlineAt ?? null,
    refundPolicyText,
    tieBreakerText:
      mode.tieBreakerSummary ||
      (isSolo
        ? 'Solo challenge is verified strictly against your final replayed score.'
        : 'Deterministic tie-breaker criteria locked for this competition.'),
    disconnectPolicyText:
      mode.disconnectPolicySummary || 'Deterministic disconnect & timeout rules apply.',
    engineType: game.engineType,
    engineVersion: game.engineVersion,
    maxEntriesPerUserBracket: mode.maxEntriesPerUserBracket,
    ...(targetScore > 0 ? { targetScore } : {}),
    gameRules: resolvedGameRules,
    requiredLegalDocs: requiredDocs,
    needsConsent,
  };
}

export async function getAdminArenaStudioSnapshot(platformId: string): Promise<AdminArenaStudioSnapshot> {
  await ensureArenaDefaults(platformId);

  const platRow = (await db
    .prepare(`SELECT currency_symbol FROM platforms WHERE id = ?`)
    .get(platformId)) as { currency_symbol?: string } | undefined;
  const currencySymbol = platRow?.currency_symbol || 'P';

  const treasuryRow = (await db
    .prepare(`SELECT arena_pool_p, arena_held_pool_p, reserve_pool_p FROM platform_treasury WHERE platform_id = ?`)
    .get(platformId)) as
    | { arena_pool_p: number; arena_held_pool_p: number; reserve_pool_p: number }
    | undefined;

  const arenaPoolP = Number(treasuryRow?.arena_pool_p ?? 0);
  const arenaHeldPoolP = Number(treasuryRow?.arena_held_pool_p ?? 0);
  const reservePoolP = Number(treasuryRow?.reserve_pool_p ?? 0);

  const gameRows = (await db
    .prepare(`SELECT * FROM arena_games WHERE platform_id = ? ORDER BY sort_order ASC, title ASC`)
    .all(platformId)) as Array<Record<string, unknown>>;
  const games = gameRows.map(mapGameRow);

  const modeRows = (await db
    .prepare(`SELECT * FROM arena_modes WHERE platform_id = ? AND COALESCE(is_archived, 0) = 0 ORDER BY updated_at DESC`)
    .all(platformId)) as Array<Record<string, unknown>>;
  const modes = modeRows.map(mapModeRow);
  const modeById = new Map(modes.map((m) => [m.id, m]));

  const tierRows = (await db
    .prepare(`SELECT * FROM arena_entry_tiers WHERE platform_id = ? AND COALESCE(is_archived, 0) = 0 ORDER BY entry_fee_p ASC`)
    .all(platformId)) as Array<Record<string, unknown>>;
  const tiers = tierRows.map((tr) => mapTierRow(tr, modeById.get(String(tr.mode_id)), arenaPoolP));

  const tournamentRows = (await db
    .prepare(`
      SELECT t.*, g.title AS game_title, g.engine_type, g.engine_ready, g.engine_version, m.title AS mode_title, m.format AS mode_format,
             et.tier_label, et.entry_fee_p
      FROM arena_tournaments t
      JOIN arena_games g ON g.id = t.game_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE t.platform_id = ?
      ORDER BY t.created_at DESC
      LIMIT 100
    `)
    .all(platformId)) as Array<Record<string, unknown>>;
  const tournaments = tournamentRows.map(mapTournamentRow);

  const legalRows = (await db
    .prepare(`SELECT * FROM arena_legal_docs WHERE platform_id = ? ORDER BY doc_type ASC, version DESC`)
    .all(platformId)) as Array<Record<string, unknown>>;
  const legalDocs = legalRows.map(mapLegalDocRow);

  const gov = await getArenaGovernance(platformId);
  const replayRows = (await db
    .prepare(`
      SELECT rp.*, u.username, COALESCE(r.risk_score, 0) AS risk_score,
             t.title AS tournament_title, t.snapshot_config_json, t.deterministic_seed,
             g.title AS game_title, g.engine_type,
             e.entry_fee_p
      FROM arena_replays rp
      JOIN arena_entries e ON e.id = rp.entry_id
      JOIN arena_tournaments t ON t.id = rp.tournament_id
      JOIN arena_games g ON g.id = t.game_id
      JOIN platform_users u ON u.id = rp.user_id AND u.platform_id = rp.platform_id
      LEFT JOIN user_risk_profiles r ON r.platform_id = rp.platform_id AND r.user_id = rp.user_id
      WHERE rp.platform_id = ?
      ORDER BY CASE WHEN rp.review_status = 'held_for_staff' THEN 0 ELSE 1 END, rp.created_at DESC
      LIMIT 100
    `)
    .all(platformId)) as Array<Record<string, unknown>>;
  const replays = replayRows.map((rp) => mapReplayRow(rp, gov.minInputIntervalMs));

  const openStatuses = new Set<ArenaTournamentStatus>(['open', 'countdown', 'in_progress', 'settling', 'flagged_hold']);
  const openRooms = tournaments.filter((t) => openStatuses.has(t.status));
  const openGuaranteedLiabilityP = openRooms.reduce((sum, room) => {
    const snapTier = (room.snapshotConfig?.tier ?? {}) as Record<string, unknown>;
    return sum + Number(snapTier.maxGuaranteedLiabilityP ?? 0);
  }, 0);
  const pendingReplayCount = replays.filter((r) => r.reviewStatus === 'held_for_staff').length;

  return {
    platformId,
    currencySymbol,
    pPerGbp: P_PER_GBP,
    governance: gov,
    treasury: {
      arenaPoolP,
      arenaHeldPoolP,
      reservePoolP,
      openGuaranteedLiabilityP,
      pendingReplayCount,
      openRoomsCount: openRooms.length,
    },
    games,
    modes,
    tiers,
    tournaments,
    legalDocs,
    replays,
  };
}

export async function updateArenaGame(
  platformId: string,
  gameId: string,
  patch: Record<string, unknown>,
  staffId: string
): Promise<ArenaGame> {
  await ensureArenaDefaults(platformId);
  const existing = (await db
    .prepare(`SELECT * FROM arena_games WHERE platform_id = ? AND id = ?`)
    .get(platformId, gameId)) as Record<string, unknown> | undefined;

  if (!existing) {
    throw new ArenaCoreError(404, 'GAME_NOT_FOUND', 'Arena game not found.');
  }

  const title = typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : String(existing.title);
  const subtitle = typeof patch.subtitle === 'string' ? patch.subtitle.trim() : String(existing.subtitle ?? '');
  const description = typeof patch.description === 'string' ? patch.description.trim() : String(existing.description ?? '');
  const isActive = patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : Number(existing.is_active ?? 1);
  const killSwitchPaused =
    patch.killSwitchPaused !== undefined ? (patch.killSwitchPaused ? 1 : 0) : Number(existing.kill_switch_paused ?? 0);
  const engineVersion = String(existing.engine_version || TILE_BLITZ_ENGINE_VERSION);

  let defaultRules =
    patch.defaultRules && typeof patch.defaultRules === 'object' && !Array.isArray(patch.defaultRules)
      ? (patch.defaultRules as Record<string, unknown>)
      : safeParseJson<Record<string, unknown>>(existing.default_rules_json, {});

  if (String(existing.engine_type) === 'tile_blitz') {
    if (defaultRules.gridSize !== undefined) {
      const gs = Math.trunc(Number(defaultRules.gridSize));
      if (!Number.isFinite(gs) || gs < 6 || gs > 32) {
        throw new ArenaCoreError(400, 'INVALID_GAME_RULES', 'gridSize must be an integer between 6 and 32.');
      }
    }
    if (defaultRules.colorCount !== undefined) {
      const cc = Math.trunc(Number(defaultRules.colorCount));
      if (!Number.isFinite(cc) || cc < 5 || cc > 20) {
        throw new ArenaCoreError(400, 'INVALID_GAME_RULES', 'colorCount must be between 5 and 20.');
      }
    }
    if (defaultRules.controlMode !== undefined && defaultRules.controlMode !== 'swipe' && defaultRules.controlMode !== 'tap') {
      throw new ArenaCoreError(400, 'INVALID_GAME_RULES', 'controlMode must be "swipe" or "tap".');
    }
    if (defaultRules.durationSec !== undefined) {
      const ds = Math.trunc(Number(defaultRules.durationSec));
      if (!Number.isFinite(ds) || ds < 15 || ds > 600) {
        throw new ArenaCoreError(400, 'INVALID_GAME_RULES', 'durationSec must be between 15 and 600 seconds.');
      }
    }
    defaultRules = { ...normalizeTileBlitzRules(defaultRules) };
  }

  const now = new Date().toISOString();
  await db.prepare(`
    UPDATE arena_games
    SET title = ?, subtitle = ?, description = ?, default_rules_json = ?,
        engine_version = ?, is_active = ?, kill_switch_paused = ?, updated_by = ?, updated_at = ?
    WHERE platform_id = ? AND id = ?
  `).run(
    title,
    subtitle,
    description,
    JSON.stringify(defaultRules),
    engineVersion,
    isActive,
    killSwitchPaused,
    staffId,
    now,
    platformId,
    gameId
  );

  const updated = (await db
    .prepare(`SELECT * FROM arena_games WHERE platform_id = ? AND id = ?`)
    .get(platformId, gameId)) as Record<string, unknown>;
  return mapGameRow(updated);
}

const VALID_MODE_FORMATS: ArenaModeFormat[] = [
  'duel_1v1_live',
  'duel_1v1_async',
  'lobby_fixed',
  'lobby_flexible',
  'async_leaderboard',
  'live_elimination',
  'solo_pve_ladder',
];

export async function upsertArenaMode(
  platformId: string,
  input: Record<string, unknown>,
  staffId: string
): Promise<ArenaMode> {
  await ensureArenaDefaults(platformId);
  const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : null;
  const gameId = typeof input.gameId === 'string' ? input.gameId.trim() : '';

  const game = (await db
    .prepare(`SELECT id, engine_type FROM arena_games WHERE platform_id = ? AND id = ?`)
    .get(platformId, gameId)) as { id: string; engine_type: string } | undefined;
  if (!game) {
    throw new ArenaCoreError(404, 'GAME_NOT_FOUND', 'Parent arena game not found.');
  }

  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : '';
  if (!title) {
    throw new ArenaCoreError(400, 'INVALID_MODE_TITLE', 'Mode title is required.');
  }

  const format = String(input.format ?? 'async_leaderboard') as ArenaModeFormat;
  if (!VALID_MODE_FORMATS.includes(format)) {
    throw new ArenaCoreError(400, 'INVALID_MODE_FORMAT', 'Invalid competition mode format.');
  }

  if (game.engine_type === 'tile_blitz' && (format === 'duel_1v1_live' || format === 'live_elimination')) {
    throw new ArenaCoreError(
      400,
      'ASYNC_ONLY_GAME',
      'Tile-Clearing Blitz runs strictly in asynchronous competition modes (never live).'
    );
  }

  let minEntrants = Math.max(1, Math.trunc(Number(input.minEntrants ?? 2)));
  let maxEntrants = Math.max(minEntrants, Math.trunc(Number(input.maxEntrants ?? minEntrants)));
  let earlyCapBehavior: ArenaEarlyCapBehavior =
    input.earlyCapBehavior === 'settle_immediately' ? 'settle_immediately' : 'wait_for_deadline';
  let underMinimumPolicy: ArenaUnderMinimumPolicy =
    input.underMinimumPolicy === 'sponsor_and_settle' ? 'sponsor_and_settle' : 'auto_refund_cancel';
  // 0 = Unlimited entries per room (within room capacity), 1..20 = fixed cap
  let maxEntriesPerUserBracket = Math.max(0, Math.min(20, Math.trunc(Number(input.maxEntriesPerUserBracket ?? 1))));

  if (format === 'solo_pve_ladder') {
    minEntrants = 1;
    maxEntrants = 1;
    earlyCapBehavior = 'settle_immediately';
    underMinimumPolicy = 'sponsor_and_settle';
  } else if (format === 'duel_1v1_live' || format === 'duel_1v1_async') {
    minEntrants = 2;
    maxEntrants = 2;
    earlyCapBehavior = 'settle_immediately';
    maxEntriesPerUserBracket = 1;
  }
  const matchmakingTimeoutSec = Math.max(10, Math.trunc(Number(input.matchmakingTimeoutSec ?? 60)));
  const postMinStartWindowSec = Math.max(5, Math.trunc(Number(input.postMinStartWindowSec ?? 15)));
  const lobbyExpiryTtlSec = Math.max(60, Math.trunc(Number(input.lobbyExpiryTtlSec ?? 900)));
  const windowDurationSec = Math.max(60, Math.trunc(Number(input.windowDurationSec ?? 21600)));
  const settlementBufferSec = Math.max(0, Math.trunc(Number(input.settlementBufferSec ?? 120)));
  const autoSpawnEnabled = input.autoSpawnEnabled ? 1 : 0;
  const targetOpenRooms = Math.max(1, Math.min(20, Math.trunc(Number(input.targetOpenRooms ?? 1))));
  const dailyUserEntryCap = Math.max(1, Math.min(200, Math.trunc(Number(input.dailyUserEntryCap ?? 20))));
  const ruleOverrides =
    input.ruleOverrides && typeof input.ruleOverrides === 'object' && !Array.isArray(input.ruleOverrides)
      ? input.ruleOverrides
      : {};
  const tieBreakerSummary = typeof input.tieBreakerSummary === 'string' ? input.tieBreakerSummary.trim() : '';
  const disconnectPolicySummary =
    typeof input.disconnectPolicySummary === 'string' ? input.disconnectPolicySummary.trim() : '';
  const isActive = input.isActive !== undefined ? (input.isActive ? 1 : 0) : 1;
  const killSwitchPaused = input.killSwitchPaused ? 1 : 0;
  const now = new Date().toISOString();

  const rawKey =
    typeof input.modeKey === 'string' && input.modeKey.trim()
      ? input.modeKey.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_')
      : title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const modeKey = rawKey || `mode_${crypto.randomBytes(3).toString('hex')}`;

  if (id) {
    const existing = (await db
      .prepare(`SELECT id, is_archived FROM arena_modes WHERE platform_id = ? AND id = ?`)
      .get(platformId, id)) as { id: string; is_archived?: number } | undefined;
    if (!existing) {
      throw new ArenaCoreError(404, 'MODE_NOT_FOUND', 'Mode not found.');
    }
    if (Boolean(existing.is_archived)) {
      throw new ArenaCoreError(409, 'MODE_ARCHIVED', 'This retired mode is archived to preserve historical records.');
    }
    await db.prepare(`
      UPDATE arena_modes
      SET title = ?, format = ?, min_entrants = ?, max_entrants = ?,
          matchmaking_timeout_sec = ?, post_min_start_window_sec = ?, lobby_expiry_ttl_sec = ?,
          window_duration_sec = ?, early_cap_behavior = ?, under_minimum_policy = ?,
          settlement_buffer_sec = ?, auto_spawn_enabled = ?, target_open_rooms = ?,
          max_entries_per_user_bracket = ?, daily_user_entry_cap = ?, rule_overrides_json = ?,
          tie_breaker_summary = ?, disconnect_policy_summary = ?,
          is_active = ?, kill_switch_paused = ?, updated_by = ?, updated_at = ?
      WHERE platform_id = ? AND id = ?
    `).run(
      title,
      format,
      minEntrants,
      maxEntrants,
      matchmakingTimeoutSec,
      postMinStartWindowSec,
      lobbyExpiryTtlSec,
      windowDurationSec,
      earlyCapBehavior,
      underMinimumPolicy,
      settlementBufferSec,
      autoSpawnEnabled,
      targetOpenRooms,
      maxEntriesPerUserBracket,
      dailyUserEntryCap,
      JSON.stringify(ruleOverrides),
      tieBreakerSummary,
      disconnectPolicySummary,
      isActive,
      killSwitchPaused,
      staffId,
      now,
      platformId,
      id
    );
    const row = (await db.prepare(`SELECT * FROM arena_modes WHERE id = ?`).get(id)) as Record<string, unknown>;
    const updatedMode = mapModeRow(row);

    // Sync empty open rooms so admin policy/rule updates apply immediately before any player enters
    const emptyOpenRooms = (await db
      .prepare(`SELECT id, snapshot_config_json FROM arena_tournaments WHERE platform_id = ? AND mode_id = ? AND status = 'open' AND entrants_count = 0`)
      .all(platformId, id)) as Array<{ id: string; snapshot_config_json: string }>;

    for (const er of emptyOpenRooms) {
      const snap = safeParseJson<Record<string, unknown>>(er.snapshot_config_json, {});
      snap.mode = {
        id: updatedMode.id,
        modeKey: updatedMode.modeKey,
        title: updatedMode.title,
        format: updatedMode.format,
        minEntrants: updatedMode.minEntrants,
        maxEntrants: updatedMode.maxEntrants,
        earlyCapBehavior: updatedMode.earlyCapBehavior,
        underMinimumPolicy: updatedMode.underMinimumPolicy,
        settlementBufferSec: updatedMode.settlementBufferSec,
        maxEntriesPerUserBracket: updatedMode.maxEntriesPerUserBracket,
        dailyUserEntryCap: updatedMode.dailyUserEntryCap,
        ruleOverrides: updatedMode.ruleOverrides,
        tieBreakerSummary: updatedMode.tieBreakerSummary,
        disconnectPolicySummary: updatedMode.disconnectPolicySummary,
      };
      await db.prepare(`
        UPDATE arena_tournaments
        SET snapshot_config_json = ?, min_entrants = ?, max_entrants = ?
        WHERE id = ? AND platform_id = ? AND status = 'open' AND entrants_count = 0
      `).run(JSON.stringify(snap), updatedMode.minEntrants, updatedMode.maxEntrants, er.id, platformId);
    }

    return updatedMode;
  }

  const newId = crypto.randomUUID();
  await db.prepare(`
    INSERT INTO arena_modes (
      id, platform_id, game_id, mode_key, title, format, min_entrants, max_entrants,
      matchmaking_timeout_sec, post_min_start_window_sec, lobby_expiry_ttl_sec, window_duration_sec,
      early_cap_behavior, under_minimum_policy, settlement_buffer_sec, auto_spawn_enabled,
      target_open_rooms, max_entries_per_user_bracket, daily_user_entry_cap, rule_overrides_json,
      tie_breaker_summary, disconnect_policy_summary, is_active, kill_switch_paused, updated_by, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId,
    platformId,
    gameId,
    `${modeKey}_${newId.slice(0, 4)}`,
    title,
    format,
    minEntrants,
    maxEntrants,
    matchmakingTimeoutSec,
    postMinStartWindowSec,
    lobbyExpiryTtlSec,
    windowDurationSec,
    earlyCapBehavior,
    underMinimumPolicy,
    settlementBufferSec,
    autoSpawnEnabled,
    targetOpenRooms,
    maxEntriesPerUserBracket,
    dailyUserEntryCap,
    JSON.stringify(ruleOverrides),
    tieBreakerSummary,
    disconnectPolicySummary,
    isActive,
    killSwitchPaused,
    staffId,
    now
  );

  const row = (await db.prepare(`SELECT * FROM arena_modes WHERE id = ?`).get(newId)) as Record<string, unknown>;
  return mapModeRow(row);
}

export async function upsertArenaTier(
  platformId: string,
  input: Record<string, unknown>,
  staffId: string
): Promise<ArenaEntryTier> {
  await ensureArenaDefaults(platformId);
  const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : null;
  const modeId = typeof input.modeId === 'string' ? input.modeId.trim() : '';

  const modeRow = (await db
    .prepare(`SELECT * FROM arena_modes WHERE platform_id = ? AND id = ?`)
    .get(platformId, modeId)) as Record<string, unknown> | undefined;

  if (!modeRow) {
    throw new ArenaCoreError(404, 'MODE_NOT_FOUND', 'Parent competition mode not found.');
  }
  if (Boolean(modeRow.is_archived)) {
    throw new ArenaCoreError(409, 'MODE_ARCHIVED', 'Cannot modify tiers on a retired competition mode.');
  }
  const mode = mapModeRow(modeRow);

  const tierLabel = typeof input.tierLabel === 'string' && input.tierLabel.trim() ? input.tierLabel.trim() : '';
  if (!tierLabel) {
    throw new ArenaCoreError(400, 'INVALID_TIER_LABEL', 'Entry tier label is required.');
  }

  const entryFeeP = Math.trunc(Number(input.entryFeeP ?? 0));
  if (!Number.isFinite(entryFeeP) || entryFeeP < 1) {
    throw new ArenaCoreError(400, 'INVALID_ENTRY_FEE', 'Entry fee must be at least 1 P (0 P practice tiers are disabled in Arena Core).');
  }

  const platformFeeBps = Math.max(0, Math.min(5000, Math.trunc(Number(input.platformFeeBps ?? 500))));
  let basePayouts = normalizeBasePayouts(input.basePayouts);
  let milestoneTables = normalizeMilestones(input.milestoneTables);
  if (mode.format === 'solo_pve_ladder') {
    // Solo format has exactly 1 payout prize for the single entrant goal; milestones do not apply
    basePayouts = [basePayouts[0] ?? { rank: 1, prizeP: entryFeeP }];
    milestoneTables = [];
  } else if (mode.format === 'duel_1v1_live' || mode.format === 'duel_1v1_async') {
    // 1v1 duels have at most 2 ranks (winner, runner-up)
    basePayouts = basePayouts.slice(0, 2);
    milestoneTables = [];
  }
  const bounties = normalizeBounties(input.bounties);
  const allowArenaSubsidy = Boolean(input.allowArenaSubsidy);
  const isActive = input.isActive !== undefined ? (input.isActive ? 1 : 0) : 1;
  const killSwitchPaused = input.killSwitchPaused ? 1 : 0;

  const currentArenaPoolP = await getCurrentArenaPoolBalance(platformId);
  const underwrite = computeTierUnderwriteSummary({
    entryFeeP,
    platformFeeBps,
    minEntrants: mode.minEntrants,
    maxEntrants: mode.maxEntrants,
    basePayouts,
    milestoneTables,
    bounties,
    allowArenaSubsidy,
    currentArenaPoolP,
  });

  if (!underwrite.valid) {
    throw new ArenaCoreError(400, 'TIER_UNDERWRITE_BLOCKED', underwrite.validationError || 'Tier configuration failed underwrite check.');
  }

  const now = new Date().toISOString();

  if (id) {
    const existing = (await db
      .prepare(`SELECT id, is_archived FROM arena_entry_tiers WHERE platform_id = ? AND id = ?`)
      .get(platformId, id)) as { id: string; is_archived?: number } | undefined;
    if (!existing) {
      throw new ArenaCoreError(404, 'TIER_NOT_FOUND', 'Entry tier not found.');
    }
    if (Boolean(existing.is_archived)) {
      throw new ArenaCoreError(409, 'TIER_ARCHIVED', 'This retired tier is archived to preserve historical records.');
    }
    await db.prepare(`
      UPDATE arena_entry_tiers
      SET tier_label = ?, entry_fee_p = ?, platform_fee_bps = ?,
          base_payouts_json = ?, milestone_tables_json = ?, bounties_json = ?,
          min_collected_prize_p = ?, max_guaranteed_liability_p = ?, allow_arena_subsidy = ?,
          is_active = ?, kill_switch_paused = ?, updated_by = ?, updated_at = ?
      WHERE platform_id = ? AND id = ?
    `).run(
      tierLabel,
      entryFeeP,
      platformFeeBps,
      JSON.stringify(basePayouts),
      JSON.stringify(milestoneTables),
      JSON.stringify(bounties),
      underwrite.minCollectedPrizeP,
      underwrite.maxGuaranteedLiabilityP,
      allowArenaSubsidy ? 1 : 0,
      isActive,
      killSwitchPaused,
      staffId,
      now,
      platformId,
      id
    );
    const updatedRow = (await db.prepare(`SELECT * FROM arena_entry_tiers WHERE id = ?`).get(id)) as Record<string, unknown>;
    return mapTierRow(updatedRow, mode, currentArenaPoolP);
  }

  const newId = crypto.randomUUID();
  await db.prepare(`
    INSERT INTO arena_entry_tiers (
      id, platform_id, mode_id, tier_label, entry_fee_p, platform_fee_bps,
      base_payouts_json, milestone_tables_json, bounties_json,
      min_collected_prize_p, max_guaranteed_liability_p, allow_arena_subsidy,
      is_active, kill_switch_paused, updated_by, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId,
    platformId,
    modeId,
    tierLabel,
    entryFeeP,
    platformFeeBps,
    JSON.stringify(basePayouts),
    JSON.stringify(milestoneTables),
    JSON.stringify(bounties),
    underwrite.minCollectedPrizeP,
    underwrite.maxGuaranteedLiabilityP,
    allowArenaSubsidy ? 1 : 0,
    isActive,
    killSwitchPaused,
    staffId,
    now
  );

  const insertedRow = (await db.prepare(`SELECT * FROM arena_entry_tiers WHERE id = ?`).get(newId)) as Record<string, unknown>;
  return mapTierRow(insertedRow, mode, currentArenaPoolP);
}

export async function deleteArenaTier(platformId: string, tierId: string): Promise<{ archived: boolean }> {
  const activeRooms = (await db
    .prepare(`SELECT COUNT(*) AS count FROM arena_tournaments WHERE platform_id = ? AND tier_id = ? AND status IN ('open', 'countdown', 'in_progress', 'settling', 'flagged_hold')`)
    .get(platformId, tierId)) as { count: number | string };

  if (Number(activeRooms?.count ?? 0) > 0) {
    throw new ArenaCoreError(409, 'TIER_HAS_ACTIVE_ROOMS', 'Cancel or settle active rooms on this tier before removing it.');
  }

  const historicalRooms = (await db
    .prepare(`SELECT COUNT(*) AS count FROM arena_tournaments WHERE platform_id = ? AND tier_id = ?`)
    .get(platformId, tierId)) as { count: number | string };

  if (Number(historicalRooms?.count ?? 0) > 0) {
    const now = new Date().toISOString();
    await db.prepare(`
      UPDATE arena_entry_tiers
      SET is_active = 0, is_archived = 1, updated_at = ?
      WHERE platform_id = ? AND id = ?
    `).run(now, platformId, tierId);
    return { archived: true };
  }

  await db.prepare(`DELETE FROM arena_entry_tiers WHERE platform_id = ? AND id = ?`).run(platformId, tierId);
  return { archived: false };
}

export async function deleteArenaMode(platformId: string, modeId: string): Promise<{ archived: boolean }> {
  const activeRooms = (await db
    .prepare(`SELECT COUNT(*) AS count FROM arena_tournaments WHERE platform_id = ? AND mode_id = ? AND status IN ('open', 'countdown', 'in_progress', 'settling', 'flagged_hold')`)
    .get(platformId, modeId)) as { count: number | string };

  if (Number(activeRooms?.count ?? 0) > 0) {
    throw new ArenaCoreError(409, 'MODE_HAS_ACTIVE_ROOMS', 'Cancel or settle active rooms on this mode before removing it.');
  }

  const historicalRooms = (await db
    .prepare(`
      SELECT COUNT(*) AS count
      FROM arena_tournaments t
      LEFT JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE t.platform_id = ? AND (t.mode_id = ? OR et.mode_id = ?)
    `)
    .get(platformId, modeId, modeId)) as { count: number | string };

  if (Number(historicalRooms?.count ?? 0) > 0) {
    const now = new Date().toISOString();
    await db.prepare(`
      UPDATE arena_modes
      SET is_active = 0, is_archived = 1, updated_at = ?
      WHERE platform_id = ? AND id = ?
    `).run(now, platformId, modeId);
    await db.prepare(`
      UPDATE arena_entry_tiers
      SET is_active = 0, is_archived = 1, updated_at = ?
      WHERE platform_id = ? AND mode_id = ?
    `).run(now, platformId, modeId);
    return { archived: true };
  }

  await db.prepare(`DELETE FROM arena_modes WHERE platform_id = ? AND id = ?`).run(platformId, modeId);
  return { archived: false };
}

export async function publishArenaLegalDoc(
  platformId: string,
  input: Record<string, unknown>,
  staffId: string
): Promise<ArenaLegalDoc> {
  await ensureArenaDefaults(platformId);
  const docType = String(input.docType ?? '') as ArenaLegalDocType;
  if (!['master_terms', 'game_rules', 'eula', 'privacy_policy'].includes(docType)) {
    throw new ArenaCoreError(400, 'INVALID_DOC_TYPE', 'Legal document type must be master_terms, game_rules, eula, or privacy_policy.');
  }

  const gameId = docType === 'game_rules' && typeof input.gameId === 'string' && input.gameId.trim() ? input.gameId.trim() : null;
  if (docType === 'game_rules' && !gameId) {
    throw new ArenaCoreError(400, 'GAME_ID_REQUIRED', 'Select a game when publishing Game-Specific Rules.');
  }

  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : '';
  const bodyMarkdown = typeof input.bodyMarkdown === 'string' ? input.bodyMarkdown.trim() : '';
  if (!title || !bodyMarkdown) {
    throw new ArenaCoreError(400, 'DOC_CONTENT_REQUIRED', 'Document title and content are required.');
  }

  const requireReconsent = input.requireReconsent !== undefined ? Boolean(input.requireReconsent) : true;
  const maxVerRow = gameId
    ? ((await db
        .prepare(`SELECT COALESCE(MAX(version), 0) AS max_ver FROM arena_legal_docs WHERE platform_id = ? AND doc_type = ? AND game_id = ?`)
        .get(platformId, docType, gameId)) as { max_ver: number | string })
    : ((await db
        .prepare(`SELECT COALESCE(MAX(version), 0) AS max_ver FROM arena_legal_docs WHERE platform_id = ? AND doc_type = ? AND game_id IS NULL`)
        .get(platformId, docType)) as { max_ver: number | string });

  const nextVersion = Number(maxVerRow?.max_ver ?? 0) + 1;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.prepare(`
    INSERT INTO arena_legal_docs (
      id, platform_id, doc_type, game_id, version, title, body_markdown,
      significant_terms_overrides_json, require_reconsent, is_published, published_by, published_at, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `).run(
    id,
    platformId,
    docType,
    gameId,
    nextVersion,
    title,
    bodyMarkdown,
    JSON.stringify(
      input.significantTermsOverrides && typeof input.significantTermsOverrides === 'object'
        ? input.significantTermsOverrides
        : {}
    ),
    requireReconsent ? 1 : 0,
    staffId,
    now,
    now
  );

  const row = (await db.prepare(`SELECT * FROM arena_legal_docs WHERE id = ?`).get(id)) as Record<string, unknown>;
  return mapLegalDocRow(row);
}

export async function recordArenaLegalAcceptance(params: {
  req: Request;
  platformId: string;
  userId: string;
  docIds: string[];
}): Promise<{ acceptedCount: number }> {
  const { req, platformId, userId, docIds } = params;
  const cleanIds = Array.from(new Set(docIds.map((id) => String(id).trim()).filter(Boolean)));
  if (cleanIds.length === 0) {
    throw new ArenaCoreError(400, 'NO_DOCS_SELECTED', 'Select at least one legal document to accept.');
  }

  const telemetry = extractClientTelemetry(req);
  const now = new Date().toISOString();
  let acceptedCount = 0;

  for (const docId of cleanIds) {
    const doc = (await db
      .prepare(`SELECT id, doc_type, version FROM arena_legal_docs WHERE platform_id = ? AND id = ? AND is_published = 1`)
      .get(platformId, docId)) as { id: string; doc_type: string; version: number } | undefined;
    if (!doc) continue;

    const info = await db
      .prepare(`
        INSERT INTO arena_legal_acceptances (id, platform_id, user_id, doc_id, doc_type, version, ip_hash, accepted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (platform_id, user_id, doc_id) DO NOTHING
      `)
      .run(crypto.randomUUID(), platformId, userId, doc.id, doc.doc_type, doc.version, telemetry.ipHash, now);

    if (Number(info.changes ?? 0) > 0) {
      acceptedCount += 1;
    }
  }

  return { acceptedCount };
}

export async function spawnArenaTournament(params: {
  platformId: string;
  tierId: string;
  title?: string;
}): Promise<ArenaTournament> {
  const { platformId, tierId, title } = params;
  await ensureArenaDefaults(platformId);

  const gov = await getArenaGovernance(platformId);
  if (gov.globalKillSwitchPaused) {
    throw new ArenaCoreError(409, 'ARENA_PAUSED', 'Global Arena Kill-Switch is active.');
  }

  const tierRow = (await db
    .prepare(`SELECT * FROM arena_entry_tiers WHERE platform_id = ? AND id = ?`)
    .get(platformId, tierId)) as Record<string, unknown> | undefined;
  if (!tierRow) throw new ArenaCoreError(404, 'TIER_NOT_FOUND', 'Entry tier not found.');

  const modeRow = (await db
    .prepare(`SELECT * FROM arena_modes WHERE platform_id = ? AND id = ?`)
    .get(platformId, String(tierRow.mode_id))) as Record<string, unknown> | undefined;
  if (!modeRow) throw new ArenaCoreError(404, 'MODE_NOT_FOUND', 'Mode not found.');
  const mode = mapModeRow(modeRow);

  const gameRow = (await db
    .prepare(`SELECT * FROM arena_games WHERE platform_id = ? AND id = ?`)
    .get(platformId, mode.gameId)) as Record<string, unknown> | undefined;
  if (!gameRow) throw new ArenaCoreError(404, 'GAME_NOT_FOUND', 'Game not found.');
  const game = mapGameRow(gameRow);

  const arenaPoolP = await getCurrentArenaPoolBalance(platformId);
  const tier = mapTierRow(tierRow, mode, arenaPoolP);

  if (!game.isActive || game.killSwitchPaused || !mode.isActive || mode.killSwitchPaused || !tier.isActive || tier.killSwitchPaused || Boolean(modeRow.is_archived) || Boolean(tierRow.is_archived)) {
    throw new ArenaCoreError(409, 'COMPETITION_PAUSED', 'Game, mode, or entry tier is inactive, retired, or paused.');
  }

  if (!tier.underwrite?.valid) {
    throw new ArenaCoreError(400, 'TIER_UNDERWRITE_BLOCKED', tier.underwrite?.validationError || 'Tier failed underwrite check.');
  }

  // Verify Arena pool holds sufficient liquidity to pre-fund this room's guaranteed prizes
  const openRoomsLiabilityRow = (await db
    .prepare(`
      SELECT snapshot_config_json
      FROM arena_tournaments
      WHERE platform_id = ? AND status IN ('open', 'countdown', 'in_progress', 'settling', 'flagged_hold')
    `)
    .all(platformId)) as Array<{ snapshot_config_json: string }>;

  const existingOpenGuaranteedP = openRoomsLiabilityRow.reduce((sum, r) => {
    const snap = safeParseJson<Record<string, unknown>>(r.snapshot_config_json, {});
    const snapTier = (snap.tier ?? {}) as Record<string, unknown>;
    return sum + Number(snapTier.maxGuaranteedLiabilityP ?? 0);
  }, 0);

  const neededPoolP = existingOpenGuaranteedP + tier.maxGuaranteedLiabilityP;
  if (arenaPoolP < neededPoolP) {
    throw new ArenaCoreError(
      400,
      'INSUFFICIENT_ARENA_PREFUNDING',
      `Opening this room requires P${neededPoolP.toLocaleString()} pre-funded in the Arena budget pool (existing open liability P${existingOpenGuaranteedP.toLocaleString()} + new room P${tier.maxGuaranteedLiabilityP.toLocaleString()}; current Arena pool P${arenaPoolP.toLocaleString()}). Transfer funds to Arena first.`
    );
  }

  const legalDocs = await getLatestPublishedLegalDocs(platformId, game.id);
  const nowMs = Date.now();
  const opensAt = new Date(nowMs).toISOString();
  const registrationClosesAt = new Date(nowMs + mode.windowDurationSec * 1000).toISOString();
  const submissionDeadlineAt = new Date(nowMs + (mode.windowDurationSec + mode.settlementBufferSec) * 1000).toISOString();
  const deterministicSeed = crypto.randomBytes(16).toString('hex');

  const snapshotConfig = {
    capturedAt: opensAt,
    game: {
      id: game.id,
      slug: game.slug,
      engineType: game.engineType,
      engineVersion: game.engineVersion,
      title: game.title,
      defaultRules: game.defaultRules,
    },
    mode: {
      id: mode.id,
      modeKey: mode.modeKey,
      title: mode.title,
      format: mode.format,
      minEntrants: mode.minEntrants,
      maxEntrants: mode.maxEntrants,
      earlyCapBehavior: mode.earlyCapBehavior,
      underMinimumPolicy: mode.underMinimumPolicy,
      settlementBufferSec: mode.settlementBufferSec,
      maxEntriesPerUserBracket: mode.maxEntriesPerUserBracket,
      dailyUserEntryCap: mode.dailyUserEntryCap,
      ruleOverrides: mode.ruleOverrides,
      tieBreakerSummary: mode.tieBreakerSummary,
      disconnectPolicySummary: mode.disconnectPolicySummary,
    },
    tier: {
      id: tier.id,
      tierLabel: tier.tierLabel,
      entryFeeP: tier.entryFeeP,
      platformFeeBps: tier.platformFeeBps,
      prizeShareP: tier.prizeShareP,
      feeShareP: tier.feeShareP,
      basePayouts: tier.basePayouts,
      milestoneTables: tier.milestoneTables,
      bounties: tier.bounties,
      maxGuaranteedLiabilityP: tier.maxGuaranteedLiabilityP,
      allowArenaSubsidy: tier.allowArenaSubsidy,
    },
    legalDocVersions: legalDocs.map((d) => ({ docId: d.id, docType: d.docType, version: d.version })),
  };

  const id = crypto.randomUUID();
  const roomTitle = (title && title.trim()) || `${game.title} · ${tier.tierLabel}`;

  await db.prepare(`
    INSERT INTO arena_tournaments (
      id, platform_id, game_id, mode_id, tier_id, title, status,
      snapshot_config_json, deterministic_seed, deterministic_payload_json,
      entrants_count, min_entrants, max_entrants,
      opens_at, registration_closes_at, submission_deadline_at, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, '{}', 0, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    platformId,
    game.id,
    mode.id,
    tier.id,
    roomTitle,
    JSON.stringify(snapshotConfig),
    deterministicSeed,
    mode.minEntrants,
    mode.maxEntrants,
    opensAt,
    registrationClosesAt,
    submissionDeadlineAt,
    opensAt
  );

  const row = (await db
    .prepare(`
      SELECT t.*, g.title AS game_title, g.engine_type, g.engine_ready, g.engine_version, m.title AS mode_title, m.format AS mode_format,
             et.tier_label, et.entry_fee_p
      FROM arena_tournaments t
      JOIN arena_games g ON g.id = t.game_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE t.id = ?
    `)
    .get(id)) as Record<string, unknown>;

  return mapTournamentRow(row);
}

export async function getTournamentTermsForUser(params: {
  platformId: string;
  tournamentId?: string;
  tierId?: string;
  userId?: string | null;
}): Promise<{ tournament: ArenaTournament | null; terms: ArenaSignificantTerms }> {
  const { platformId, tournamentId, tierId, userId } = params;
  await ensureArenaDefaults(platformId);

  const platRow = (await db
    .prepare(`SELECT currency_symbol FROM platforms WHERE id = ?`)
    .get(platformId)) as { currency_symbol?: string } | undefined;
  const currencySymbol = platRow?.currency_symbol || 'P';

  let tournament: ArenaTournament | null = null;
  let resolvedTierId = tierId || '';

  if (tournamentId) {
    const tRow = (await db
      .prepare(`
        SELECT t.*, g.title AS game_title, g.engine_type, g.engine_ready, g.engine_version, m.title AS mode_title, m.format AS mode_format,
               et.tier_label, et.entry_fee_p
        FROM arena_tournaments t
        JOIN arena_games g ON g.id = t.game_id
        JOIN arena_modes m ON m.id = t.mode_id
        JOIN arena_entry_tiers et ON et.id = t.tier_id
        WHERE t.platform_id = ? AND t.id = ?
      `)
      .get(platformId, tournamentId)) as Record<string, unknown> | undefined;

    if (!tRow) {
      throw new ArenaCoreError(404, 'TOURNAMENT_NOT_FOUND', 'Competition room not found.');
    }
    tournament = mapTournamentRow(tRow);
    resolvedTierId = tournament.tierId;
  }

  const tierRow = (await db
    .prepare(`SELECT * FROM arena_entry_tiers WHERE platform_id = ? AND id = ?`)
    .get(platformId, resolvedTierId)) as Record<string, unknown> | undefined;
  if (!tierRow) throw new ArenaCoreError(404, 'TIER_NOT_FOUND', 'Entry tier not found.');

  const modeRow = (await db
    .prepare(`SELECT * FROM arena_modes WHERE platform_id = ? AND id = ?`)
    .get(platformId, String(tierRow.mode_id))) as Record<string, unknown> | undefined;
  if (!modeRow) throw new ArenaCoreError(404, 'MODE_NOT_FOUND', 'Competition mode not found.');
  if (!tournamentId && (Boolean(tierRow.is_archived) || Boolean(modeRow.is_archived))) {
    throw new ArenaCoreError(409, 'COMPETITION_PAUSED', 'This competition tier or mode has been retired.');
  }
  let mode = mapModeRow(modeRow);
  if (tournament && tournament.entrantsCount > 0 && tournament.snapshotConfig?.mode) {
    const sm = tournament.snapshotConfig.mode as Record<string, unknown>;
    mode = {
      ...mode,
      title: typeof sm.title === 'string' && sm.title ? sm.title : mode.title,
      format: (typeof sm.format === 'string' && sm.format ? sm.format : mode.format) as ArenaModeFormat,
      minEntrants: Number.isFinite(Number(sm.minEntrants)) ? Number(sm.minEntrants) : mode.minEntrants,
      maxEntrants: Number.isFinite(Number(sm.maxEntrants)) ? Number(sm.maxEntrants) : mode.maxEntrants,
      earlyCapBehavior: (sm.earlyCapBehavior as ArenaEarlyCapBehavior) || mode.earlyCapBehavior,
      underMinimumPolicy: (sm.underMinimumPolicy as ArenaUnderMinimumPolicy) || mode.underMinimumPolicy,
      ruleOverrides:
        sm.ruleOverrides && typeof sm.ruleOverrides === 'object'
          ? (sm.ruleOverrides as Record<string, unknown>)
          : mode.ruleOverrides,
      tieBreakerSummary: typeof sm.tieBreakerSummary === 'string' ? sm.tieBreakerSummary : mode.tieBreakerSummary,
      disconnectPolicySummary:
        typeof sm.disconnectPolicySummary === 'string' ? sm.disconnectPolicySummary : mode.disconnectPolicySummary,
    };
  }

  const gameRow = (await db
    .prepare(`SELECT * FROM arena_games WHERE platform_id = ? AND id = ?`)
    .get(platformId, mode.gameId)) as Record<string, unknown> | undefined;
  if (!gameRow) throw new ArenaCoreError(404, 'GAME_NOT_FOUND', 'Arena game not found.');
  let game = mapGameRow(gameRow);
  if (tournament && tournament.entrantsCount > 0 && tournament.snapshotConfig?.game) {
    const sg = tournament.snapshotConfig.game as Record<string, unknown>;
    if (sg.defaultRules && typeof sg.defaultRules === 'object' && !Array.isArray(sg.defaultRules)) {
      game = {
        ...game,
        defaultRules: sg.defaultRules as Record<string, unknown>,
      };
    }
  }

  const tier = mapTierRow(tierRow, mode, await getCurrentArenaPoolBalance(platformId));
  const terms = await buildSignificantTerms({
    platformId,
    currencySymbol,
    game,
    mode,
    tier,
    tournament,
    userId,
  });

  return { tournament, terms };
}

function isAsyncModeFormat(format: string): boolean {
  return format !== 'duel_1v1_live' && format !== 'live_elimination';
}

function isRoomJoinableForFormat(params: {
  status: string;
  modeFormat: string;
  entrantsCount: number;
  maxEntrants: number;
  registrationClosesAt?: string | null;
}): boolean {
  if (params.entrantsCount >= params.maxEntrants) return false;
  const openBasic = params.status === 'open' || params.status === 'countdown';
  const openAsync = params.status === 'in_progress' && isAsyncModeFormat(params.modeFormat);
  if (!openBasic && !openAsync) return false;
  if (params.registrationClosesAt) {
    const closesMs = Date.parse(params.registrationClosesAt);
    if (Number.isFinite(closesMs) && Date.now() >= closesMs) return false;
  }
  return true;
}

async function findUserActiveLeaderboardForMode(params: {
  platformId: string;
  userId: string;
  modeId: string;
  excludeTournamentId?: string;
}): Promise<{
  tournamentId: string;
  tierId: string;
  entryFeeP: number;
  title: string;
  status: string;
  modeFormat: string;
  entrantsCount: number;
  maxEntrants: number;
  registrationClosesAt: string | null;
} | null> {
  const { platformId, userId, modeId, excludeTournamentId } = params;
  const queryParams: unknown[] = [platformId, userId, modeId];
  const excludeClause = excludeTournamentId ? 'AND t.id != ?' : '';
  if (excludeTournamentId) {
    queryParams.push(excludeTournamentId);
  }
  const row = (await db
    .prepare(`
      SELECT t.id AS tournament_id, t.tier_id, et.entry_fee_p, t.title, t.status, m.format AS mode_format,
             t.entrants_count, t.max_entrants, t.registration_closes_at, t.snapshot_config_json
      FROM arena_entries e
      JOIN arena_tournaments t ON t.id = e.tournament_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE e.platform_id = ?
        AND e.user_id = ?
        AND e.status != 'refunded'
        AND t.mode_id = ?
        AND t.status NOT IN ('settled', 'cancelled_refunded')
        ${excludeClause}
      ORDER BY t.created_at DESC
      LIMIT 1
    `)
    .get(...queryParams)) as Record<string, unknown> | undefined;

  if (!row) return null;
  const snap = safeParseJson<Record<string, unknown>>(String(row.snapshot_config_json ?? '{}'), {});
  const snapMode = (snap.mode ?? {}) as Record<string, unknown>;
  const snapTier = (snap.tier ?? {}) as Record<string, unknown>;
  return {
    tournamentId: String(row.tournament_id),
    tierId: String(row.tier_id),
    entryFeeP: Number(snapTier.entryFeeP ?? row.entry_fee_p ?? 0),
    title: String(row.title),
    status: String(row.status),
    modeFormat: String(snapMode.format || row.mode_format),
    entrantsCount: Number(row.entrants_count ?? 0),
    maxEntrants: Number(row.max_entrants ?? 0),
    registrationClosesAt: row.registration_closes_at ? String(row.registration_closes_at) : null,
  };
}

export async function enterArenaTournamentCore(params: {
  req: Request;
  platformId: string;
  userId: string;
  tournamentId: string;
  acceptedDocIds?: string[];
  idempotencyKey?: string;
}): Promise<{
  entry: ArenaEntryRecord;
  balanceAfter: number;
}> {
  const { req, platformId, userId, tournamentId, acceptedDocIds } = params;
  await ensureArenaDefaults(platformId);

  const gov = await getArenaGovernance(platformId);
  if (gov.globalKillSwitchPaused) {
    throw new ArenaCoreError(409, 'ARENA_PAUSED', 'Challenge Arena is temporarily paused for maintenance.');
  }

  const tRow = (await db
    .prepare(`
      SELECT t.*, g.title AS game_title, g.engine_type, g.engine_ready, g.engine_version, g.is_active AS game_active, g.kill_switch_paused AS game_paused,
             m.title AS mode_title, m.format AS mode_format, m.is_active AS mode_active, m.kill_switch_paused AS mode_paused,
             m.max_entries_per_user_bracket, m.daily_user_entry_cap,
             et.tier_label, et.entry_fee_p AS tier_entry_fee_p, et.is_active AS tier_active, et.kill_switch_paused AS tier_paused
      FROM arena_tournaments t
      JOIN arena_games g ON g.id = t.game_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE t.platform_id = ? AND t.id = ?
    `)
    .get(platformId, tournamentId)) as Record<string, unknown> | undefined;

  if (!tRow) {
    throw new ArenaCoreError(404, 'TOURNAMENT_NOT_FOUND', 'Competition room not found.');
  }

  if (!Boolean(tRow.engine_ready)) {
    throw new ArenaCoreError(
      409,
      'GAME_ENGINE_NOT_YET_DEPLOYED',
      `${String(tRow.game_title)} is registered in Arena Core and awaiting its dedicated game build. No balance was charged.`
    );
  }

  if (
    !Boolean(tRow.game_active) ||
    Boolean(tRow.game_paused) ||
    !Boolean(tRow.mode_active) ||
    Boolean(tRow.mode_paused) ||
    !Boolean(tRow.tier_active) ||
    Boolean(tRow.tier_paused)
  ) {
    throw new ArenaCoreError(409, 'COMPETITION_PAUSED', 'Entries for this competition are currently paused.');
  }

  const tournament = mapTournamentRow(tRow);
  if (tournament.entrantsCount >= tournament.maxEntrants) {
    throw new ArenaCoreError(409, 'ROOM_FULL', 'This competition room is already full.');
  }

  const snapMode = (tournament.snapshotConfig?.mode ?? {}) as Record<string, unknown>;
  const effectiveModeFormat = String(snapMode.format || tRow.mode_format);

  if (
    !isRoomJoinableForFormat({
      status: tournament.status,
      modeFormat: effectiveModeFormat,
      entrantsCount: tournament.entrantsCount,
      maxEntrants: tournament.maxEntrants,
      registrationClosesAt: tournament.registrationClosesAt,
    })
  ) {
    throw new ArenaCoreError(409, 'ROOM_CLOSED', 'This competition room is no longer accepting entries.');
  }

  // Enforce 1 active leaderboard competition per Section 2 mode across all Section 3 entry amounts
  const activeOtherRoom = await findUserActiveLeaderboardForMode({
    platformId,
    userId,
    modeId: String(tRow.mode_id),
    excludeTournamentId: tournamentId,
  });
  if (activeOtherRoom) {
    throw new ArenaCoreError(
      409,
      'ACTIVE_LEADERBOARD_EXISTS',
      `You already have an active leaderboard competition in this mode ("${activeOtherRoom.title}" · ${activeOtherRoom.entryFeeP} P). Wait until it concludes before entering another room or entry amount.`
    );
  }

  // Record explicit consent if user ticked legal agreement checkbox in modal
  if (Array.isArray(acceptedDocIds) && acceptedDocIds.length > 0) {
    await recordArenaLegalAcceptance({ req, platformId, userId, docIds: acceptedDocIds });
  }

  const { terms } = await getTournamentTermsForUser({ platformId, tournamentId, userId });
  if (terms.needsConsent) {
    throw new ArenaCoreError(
      412,
      'LEGAL_CONSENT_REQUIRED',
      'Please review and accept the latest Arena Terms & Rules before entering.'
    );
  }

  const existingBracketRow = (await db
    .prepare(`SELECT COUNT(*) AS count FROM arena_entries WHERE platform_id = ? AND tournament_id = ? AND user_id = ? AND status != 'refunded'`)
    .get(platformId, tournamentId, userId)) as { count: number | string };
  const existingBracketCount = Number(existingBracketRow?.count ?? 0);

  const maxPerBracket = Number(snapMode.maxEntriesPerUserBracket ?? tRow.max_entries_per_user_bracket ?? 1);
  if (maxPerBracket > 0 && existingBracketCount >= maxPerBracket) {
    throw new ArenaCoreError(409, 'BRACKET_ENTRY_CAP', `Maximum ${maxPerBracket} entry allowed per user in this room.`);
  }

  const modeId = String(tRow.mode_id);
  const dailyCap = Number(tRow.daily_user_entry_cap ?? 20);
  if (dailyCap > 0) {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const dailyCountRow = (await db
      .prepare(`
        SELECT COUNT(*) AS count
        FROM arena_entries e
        JOIN arena_tournaments t ON t.id = e.tournament_id
        WHERE e.platform_id = ?
          AND e.user_id = ?
          AND t.mode_id = ?
          AND e.status != 'refunded'
          AND substr(e.created_at, 1, 10) = ?
      `)
      .get(platformId, userId, modeId, todayPrefix)) as { count: number | string };
    if (Number(dailyCountRow?.count ?? 0) >= dailyCap) {
      throw new ArenaCoreError(
        409,
        'DAILY_ENTRY_CAP',
        `Daily entry limit (${dailyCap}) reached for ${String(tRow.mode_title || 'this mode')} today.`
      );
    }
  }

  const attemptNumber = existingBracketCount + 1;
  const entryId = crypto.randomUUID();
  const snapGame = (tournament.snapshotConfig?.game ?? {}) as Record<string, unknown>;
  const snapEngineVersion = String(snapGame.engineVersion || tRow.engine_version || TILE_BLITZ_ENGINE_VERSION);
  const snapTier = (tournament.snapshotConfig?.tier ?? {}) as Record<string, unknown>;
  const entryFeeP = Number(snapTier.entryFeeP ?? terms.entryFeeP);
  const platformFeeBps = Number(snapTier.platformFeeBps ?? 500);
  const split = computeArenaEntrySplit(entryFeeP, platformFeeBps);
  const holdIdem =
    params.idempotencyKey?.trim() || `arena_entry_${tournamentId}_${userId}_a${attemptNumber}`;

  const ledgerTx = await executeAtomicLedgerMutation({
    platformId,
    userId,
    txType: 'arena_entry',
    amount: -split.px,
    referenceType: 'arena_tournament',
    referenceId: tournamentId,
    idempotencyKey: holdIdem,
    metadata: {
      entryId,
      tournamentId,
      entryFeeP: split.px,
      prizeShareP: split.pa,
      feeShareP: split.pb,
      attemptNumber,
      engineVersion: snapEngineVersion,
    },
  });

  if (!ledgerTx.duplicate) {
    await holdArenaWagerFinance({
      platformId,
      matchId: tournamentId,
      userId,
      entryFeeP: split.px,
      feeBps: platformFeeBps,
      note: `${tournament.title} entry fee held (${terms.itemizedBreakdownText})`,
      idempotencyKey: `fin_arena_hold_${entryId}`,
    });

    const now = new Date().toISOString();
    await db.prepare(`
      INSERT INTO arena_entries (
        id, tournament_id, platform_id, user_id, attempt_number,
        entry_fee_p, prize_share_p, fee_share_p,
        hold_ledger_id, hold_idempotency_key, status, engine_version, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', ?, ?)
    `).run(
      entryId,
      tournamentId,
      platformId,
      userId,
      attemptNumber,
      split.px,
      split.pa,
      split.pb,
      ledgerTx.id,
      holdIdem,
      snapEngineVersion,
      now
    );

    await db.prepare(`
      UPDATE arena_tournaments
      SET entrants_count = entrants_count + 1,
          total_held_p = total_held_p + ?
      WHERE id = ? AND platform_id = ?
    `).run(split.px, tournamentId, platformId);
  }

  const savedEntryRow = (await db
    .prepare(`SELECT * FROM arena_entries WHERE platform_id = ? AND hold_idempotency_key = ?`)
    .get(platformId, holdIdem)) as Record<string, unknown>;

  return {
    entry: mapEntryRow(savedEntryRow),
    balanceAfter: ledgerTx.balanceAfter,
  };
}

export async function enterArenaTierOrOpenRoom(params: {
  req: Request;
  platformId: string;
  userId: string;
  tierId: string;
  acceptedDocIds?: string[];
  idempotencyKey?: string;
}): Promise<{
  entry: ArenaEntryRecord;
  balanceAfter: number;
  tournamentId: string;
}> {
  const { req, platformId, userId, tierId, acceptedDocIds, idempotencyKey } = params;
  await ensureArenaDefaults(platformId);

  const tierMeta = (await db
    .prepare(`
      SELECT et.entry_fee_p, COALESCE(et.is_archived, 0) AS tier_archived,
             m.id AS mode_id, m.format AS mode_format, COALESCE(m.is_archived, 0) AS mode_archived,
             m.max_entries_per_user_bracket, m.auto_spawn_enabled
      FROM arena_entry_tiers et
      JOIN arena_modes m ON m.id = et.mode_id
      WHERE et.platform_id = ? AND et.id = ?
    `)
    .get(platformId, tierId)) as
    | {
        entry_fee_p: number;
        tier_archived: number;
        mode_id: string;
        mode_format: string;
        mode_archived: number;
        max_entries_per_user_bracket: number;
        auto_spawn_enabled: number;
      }
    | undefined;

  if (!tierMeta) {
    throw new ArenaCoreError(404, 'TIER_NOT_FOUND', 'Entry tier not found.');
  }
  if (tierMeta.tier_archived || tierMeta.mode_archived) {
    throw new ArenaCoreError(409, 'COMPETITION_PAUSED', 'This competition tier or mode has been retired.');
  }

  const activeExisting = await findUserActiveLeaderboardForMode({
    platformId,
    userId,
    modeId: tierMeta.mode_id,
  });

  let targetTournamentId: string | undefined;

  if (activeExisting) {
    if (activeExisting.tierId !== tierId) {
      throw new ArenaCoreError(
        409,
        'ACTIVE_LEADERBOARD_EXISTS',
        `You already have an active leaderboard competition in this mode ("${activeExisting.title}" · ${activeExisting.entryFeeP} P). Wait until it concludes before entering another entry amount.`
      );
    }

    const userCountRow = (await db
      .prepare(`SELECT COUNT(*) AS count FROM arena_entries WHERE platform_id = ? AND tournament_id = ? AND user_id = ? AND status != 'refunded'`)
      .get(platformId, activeExisting.tournamentId, userId)) as { count: number | string };
    const maxPerUser = Number(tierMeta.max_entries_per_user_bracket ?? 1);
    const withinUserCap = maxPerUser === 0 || Number(userCountRow?.count ?? 0) < maxPerUser;

    if (
      withinUserCap &&
      isRoomJoinableForFormat({
        status: activeExisting.status,
        modeFormat: activeExisting.modeFormat,
        entrantsCount: activeExisting.entrantsCount,
        maxEntrants: activeExisting.maxEntrants,
        registrationClosesAt: activeExisting.registrationClosesAt,
      })
    ) {
      targetTournamentId = activeExisting.tournamentId;
    } else {
      throw new ArenaCoreError(
        409,
        'ACTIVE_LEADERBOARD_EXISTS',
        `You already have an active leaderboard competition in this mode ("${activeExisting.title}" · ${activeExisting.entryFeeP} P). Wait until it concludes before entering another.`
      );
    }
  }

  if (!targetTournamentId) {
    const candidateRooms = (await db
      .prepare(`
        SELECT id, status, entrants_count, max_entrants, registration_closes_at, snapshot_config_json
        FROM arena_tournaments
        WHERE platform_id = ? AND tier_id = ? AND status IN ('open', 'countdown', 'in_progress') AND entrants_count < max_entrants
        ORDER BY entrants_count DESC, created_at ASC
      `)
      .all(platformId, tierId)) as Array<{
      id: string;
      status: string;
      entrants_count: number;
      max_entrants: number;
      registration_closes_at: string | null;
      snapshot_config_json: string;
    }>;

    const joinableRoom = candidateRooms.find((r) => {
      const snap = safeParseJson<Record<string, unknown>>(String(r.snapshot_config_json ?? '{}'), {});
      const snapMode = (snap.mode ?? {}) as Record<string, unknown>;
      const roomFormat = String(snapMode.format || tierMeta.mode_format);
      return (
        roomFormat === tierMeta.mode_format &&
        isRoomJoinableForFormat({
          status: r.status,
          modeFormat: roomFormat,
          entrantsCount: Number(r.entrants_count ?? 0),
          maxEntrants: Number(r.max_entrants ?? 0),
          registrationClosesAt: r.registration_closes_at,
        })
      );
    });

    targetTournamentId = joinableRoom?.id;
  }

  if (!targetTournamentId) {
    if (!tierMeta.auto_spawn_enabled) {
      throw new ArenaCoreError(409, 'NO_OPEN_ROOM', 'No open competition room is currently available for this tier.');
    }
    const spawned = await spawnArenaTournament({ platformId, tierId });
    targetTournamentId = spawned.id;
  }

  const result = await enterArenaTournamentCore({
    req,
    platformId,
    userId,
    tournamentId: targetTournamentId,
    acceptedDocIds,
    idempotencyKey,
  });

  return { ...result, tournamentId: targetTournamentId };
}

export async function cancelAndRefundArenaTournament(params: {
  platformId: string;
  tournamentId: string;
  reason: string;
  staffId: string;
}): Promise<{
  tournament: ArenaTournament;
  refundedCount: number;
  refundedTotalP: number;
}> {
  const { platformId, tournamentId, reason, staffId } = params;
  const tRow = (await db
    .prepare(`SELECT * FROM arena_tournaments WHERE platform_id = ? AND id = ?`)
    .get(platformId, tournamentId)) as Record<string, unknown> | undefined;

  if (!tRow) {
    throw new ArenaCoreError(404, 'TOURNAMENT_NOT_FOUND', 'Competition room not found.');
  }

  if (tRow.status === 'settled' || tRow.status === 'cancelled_refunded') {
    throw new ArenaCoreError(409, 'TOURNAMENT_FINALIZED', `Room is already ${String(tRow.status)}.`);
  }

  const entries = (await db
    .prepare(`
      SELECT *
      FROM arena_entries
      WHERE platform_id = ? AND tournament_id = ?
        AND status IN ('held', 'playing', 'submitted', 'verified', 'flagged_review')
    `)
    .all(platformId, tournamentId)) as Array<Record<string, unknown>>;

  let refundedCount = 0;
  let refundedTotalP = 0;

  for (const e of entries) {
    const entryId = String(e.id);
    const userId = String(e.user_id);
    const amountP = Number(e.entry_fee_p ?? 0);
    if (amountP <= 0) continue;

    const refundTx = await executeAtomicLedgerMutation({
      platformId,
      userId,
      txType: 'arena_refund',
      amount: amountP,
      referenceType: 'arena_tournament',
      referenceId: tournamentId,
      idempotencyKey: `arena_refund_${entryId}`,
      metadata: { tournamentId, entryId, reason: reason.trim() },
    });

    if (!refundTx.duplicate) {
      await refundArenaWagerFinance({
        platformId,
        matchId: tournamentId,
        userId,
        amountP,
        reason: `${reason.trim()} (100% Entry Fee Refund +P${amountP})`,
        staffId,
        idempotencyKey: `fin_arena_refund_${entryId}`,
      });
    }

    await db.prepare(`
      UPDATE arena_entries
      SET status = 'refunded', settlement_ledger_id = ?
      WHERE id = ? AND platform_id = ?
    `).run(refundTx.id, entryId, platformId);

    refundedCount += 1;
    refundedTotalP += amountP;
  }

  const now = new Date().toISOString();
  await db.prepare(`
    UPDATE arena_tournaments
    SET status = 'cancelled_refunded', settled_at = ?
    WHERE id = ? AND platform_id = ?
  `).run(now, tournamentId, platformId);

  const updatedRow = (await db
    .prepare(`
      SELECT t.*, g.title AS game_title, g.engine_type, g.engine_ready, m.title AS mode_title, m.format AS mode_format,
             et.tier_label, et.entry_fee_p
      FROM arena_tournaments t
      JOIN arena_games g ON g.id = t.game_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE t.id = ?
    `)
    .get(tournamentId)) as Record<string, unknown>;

  return {
    tournament: mapTournamentRow(updatedRow),
    refundedCount,
    refundedTotalP,
  };
}

export function selectActiveMilestoneTable(params: {
  entrantsCount: number;
  basePayouts: ArenaPayoutRank[];
  milestoneTables: ArenaMilestoneTable[];
}): { label: string; payouts: ArenaPayoutRank[] } {
  let active: { label: string; payouts: ArenaPayoutRank[] } = {
    label: 'Base Guaranteed',
    payouts: params.basePayouts,
  };
  for (const ms of params.milestoneTables) {
    if (params.entrantsCount >= ms.minEntrants) {
      active = { label: ms.label, payouts: ms.payouts };
    }
  }
  return active;
}

function sortArenaEntriesForEngine(
  entries: Array<Record<string, unknown>>,
  engineType: ArenaEngineType
): Array<Record<string, unknown>> {
  return [...entries].sort((a, b) => {
    const scoreA = a.server_score !== null && a.server_score !== undefined ? Number(a.server_score) : -1;
    const scoreB = b.server_score !== null && b.server_score !== undefined ? Number(b.server_score) : -1;
    if (scoreB !== scoreA) return scoreB - scoreA;

    if (engineType === 'tile_blitz') {
      const tb1A = a.tie_breaker_primary !== null && a.tie_breaker_primary !== undefined ? Number(a.tie_breaker_primary) : -1;
      const tb1B = b.tie_breaker_primary !== null && b.tie_breaker_primary !== undefined ? Number(b.tie_breaker_primary) : -1;
      if (tb1B !== tb1A) return tb1B - tb1A; // Higher peak speed multiplier wins

      const tb2A = a.tie_breaker_secondary !== null && a.tie_breaker_secondary !== undefined ? Number(a.tie_breaker_secondary) : 999999999;
      const tb2B = b.tie_breaker_secondary !== null && b.tie_breaker_secondary !== undefined ? Number(b.tie_breaker_secondary) : 999999999;
      if (tb2A !== tb2B) return tb2A - tb2B; // Fastest elapsed time wins
    } else {
      const tb1A = a.tie_breaker_primary !== null && a.tie_breaker_primary !== undefined ? Number(a.tie_breaker_primary) : 999999999;
      const tb1B = b.tie_breaker_primary !== null && b.tie_breaker_primary !== undefined ? Number(b.tie_breaker_primary) : 999999999;
      if (tb1A !== tb1B) return tb1A - tb1B;
    }

    return String(a.created_at).localeCompare(String(b.created_at));
  });
}

function entriesAreTied(a: Record<string, unknown>, b: Record<string, unknown>, engineType: ArenaEngineType): boolean {
  const scoreA = a.server_score !== null && a.server_score !== undefined ? Number(a.server_score) : null;
  const scoreB = b.server_score !== null && b.server_score !== undefined ? Number(b.server_score) : null;
  if (scoreA === null || scoreB === null || scoreA !== scoreB) return false;

  const tb1A = a.tie_breaker_primary !== null && a.tie_breaker_primary !== undefined ? Number(a.tie_breaker_primary) : null;
  const tb1B = b.tie_breaker_primary !== null && b.tie_breaker_primary !== undefined ? Number(b.tie_breaker_primary) : null;
  if (tb1A !== tb1B) return false;

  if (engineType === 'tile_blitz') {
    const tb2A = a.tie_breaker_secondary !== null && a.tie_breaker_secondary !== undefined ? Number(a.tie_breaker_secondary) : null;
    const tb2B = b.tie_breaker_secondary !== null && b.tie_breaker_secondary !== undefined ? Number(b.tie_breaker_secondary) : null;
    if (tb2A !== tb2B) return false;
  }

  return true;
}

function computeRankedPayoutAllocation(
  sortedEntries: Array<Record<string, unknown>>,
  payoutTable: ArenaPayoutRank[],
  engineType: ArenaEngineType
): Array<{ entry: Record<string, unknown>; rank: number; prizeP: number; prizeXp: number; badgeKey?: string }> {
  const prizeBySlot = new Map<number, number>();
  const xpBySlot = new Map<number, number>();
  const badgeBySlot = new Map<number, string>();
  for (const rule of payoutTable) {
    if (rule.rank >= 1) {
      const pVal = Math.max(0, Math.trunc(Number(rule.prizeP ?? 0)));
      const xpVal = Math.max(0, Math.trunc(Number(rule.prizeXp ?? 0)));
      if (pVal > 0) prizeBySlot.set(rule.rank, pVal);
      if (xpVal > 0) xpBySlot.set(rule.rank, xpVal);
      if (rule.badgeKey) badgeBySlot.set(rule.rank, rule.badgeKey);
    }
  }

  const results: Array<{ entry: Record<string, unknown>; rank: number; prizeP: number; prizeXp: number; badgeKey?: string }> = [];
  let i = 0;
  while (i < sortedEntries.length) {
    let j = i + 1;
    while (j < sortedEntries.length && entriesAreTied(sortedEntries[i], sortedEntries[j], engineType)) {
      j++;
    }
    const startRank = i + 1;
    const groupSize = j - i;
    let combinedPrize = 0;
    let combinedXp = 0;
    for (let slot = startRank; slot < startRank + groupSize; slot++) {
      combinedPrize += prizeBySlot.get(slot) ?? 0;
      combinedXp += xpBySlot.get(slot) ?? 0;
    }
    const slotBadge = badgeBySlot.get(startRank);

    const baseShare = groupSize > 0 ? Math.floor(combinedPrize / groupSize) : 0;
    const remainder = groupSize > 0 ? combinedPrize % groupSize : 0;
    const baseXpShare = groupSize > 0 ? Math.floor(combinedXp / groupSize) : 0;
    const xpRemainder = groupSize > 0 ? combinedXp % groupSize : 0;

    for (let k = 0; k < groupSize; k++) {
      const entry = sortedEntries[i + k];
      const played = entry.server_score !== null && entry.server_score !== undefined;
      const prizeP = played && combinedPrize > 0 ? baseShare + (k < remainder ? 1 : 0) : 0;
      const prizeXp = played && combinedXp > 0 ? baseXpShare + (k < xpRemainder ? 1 : 0) : 0;
      results.push({
        entry,
        rank: startRank,
        prizeP,
        prizeXp,
        ...(played && slotBadge ? { badgeKey: slotBadge } : {}),
      });
    }
    i = j;
  }

  return results;
}

export async function settleArenaTournamentCore(params: {
  platformId: string;
  tournamentId: string;
  payoutsOverride?: Array<{ entryId: string; userId: string; rank: number; prizeP: number; prizeXp?: number }>;
  staffId?: string | null;
  note?: string;
}): Promise<{
  tournament: ArenaTournament;
  paidP: number;
  releasedP: number;
  rakeP: number;
  subsidyUsedP: number;
}> {
  const { platformId, tournamentId, payoutsOverride, staffId, note } = params;
  const tRow = (await db
    .prepare(`SELECT * FROM arena_tournaments WHERE platform_id = ? AND id = ?`)
    .get(platformId, tournamentId)) as Record<string, unknown> | undefined;

  if (!tRow) {
    throw new ArenaCoreError(404, 'TOURNAMENT_NOT_FOUND', 'Competition room not found.');
  }

  if (tRow.status === 'settled' || tRow.status === 'cancelled_refunded') {
    throw new ArenaCoreError(409, 'TOURNAMENT_FINALIZED', `Room is already ${String(tRow.status)}.`);
  }

  const flaggedCountRow = (await db
    .prepare(`SELECT COUNT(*) AS count FROM arena_replays WHERE platform_id = ? AND tournament_id = ? AND review_status = 'held_for_staff'`)
    .get(platformId, tournamentId)) as { count: number | string };
  if (Number(flaggedCountRow?.count ?? 0) > 0) {
    throw new ArenaCoreError(
      409,
      'REPLAY_HOLD_ACTIVE',
      `Resolve ${Number(flaggedCountRow?.count ?? 0)} flagged replay review(s) before settling this room.`
    );
  }

  const tournament = mapTournamentRow(tRow);
  const snapGame = (tournament.snapshotConfig?.game ?? {}) as Record<string, unknown>;
  const snapMode = (tournament.snapshotConfig?.mode ?? {}) as Record<string, unknown>;
  const snapTier = (tournament.snapshotConfig?.tier ?? {}) as Record<string, unknown>;
  const engineType = (snapGame.engineType as ArenaEngineType) || 'tile_blitz';
  const modeFormat = (snapMode.format as ArenaModeFormat) || tournament.modeFormat || 'async_leaderboard';
  const soloTargetScore = Math.max(
    0,
    Math.trunc(Number((snapMode.ruleOverrides as Record<string, unknown> | undefined)?.targetScore ?? 0))
  );

  const allNonRefundedEntries = (await db
    .prepare(`
      SELECT *
      FROM arena_entries
      WHERE platform_id = ? AND tournament_id = ? AND status IN ('held', 'playing', 'submitted', 'verified', 'forfeited')
    `)
    .all(platformId, tournamentId)) as Array<Record<string, unknown>>;

  const rankableEntries = allNonRefundedEntries.filter((e) => String(e.status) !== 'forfeited');
  const entries = sortArenaEntriesForEngine(rankableEntries, engineType);

  const totalHeldP = allNonRefundedEntries.reduce((sum, e) => sum + Number(e.entry_fee_p ?? 0), 0);
  const totalFeeShareP = allNonRefundedEntries.reduce((sum, e) => sum + Number(e.fee_share_p ?? 0), 0);
  const totalPrizeShareCollectedP = entries.reduce((sum, e) => sum + Number(e.prize_share_p ?? 0), 0);

  const basePayouts = normalizeBasePayouts(snapTier.basePayouts);
  const milestoneTables = normalizeMilestones(snapTier.milestoneTables);
  const activeTable = selectActiveMilestoneTable({
    entrantsCount: entries.length,
    basePayouts,
    milestoneTables,
  });

  const rankedAllocations = computeRankedPayoutAllocation(entries, activeTable.payouts, engineType);
  const rankByEntryId = new Map<string, number>();
  for (const r of rankedAllocations) {
    rankByEntryId.set(String(r.entry.id), r.rank);
  }

  const winnerPayouts: Array<{ entryId: string; userId: string; rank: number; amountP: number; amountXp: number }> = [];
  if (Array.isArray(payoutsOverride) && payoutsOverride.length > 0) {
    for (const p of payoutsOverride) {
      const amountP = Math.max(0, Math.trunc(Number(p.prizeP ?? 0)));
      const amountXp = Math.max(0, Math.trunc(Number(p.prizeXp ?? 0)));
      if (amountP > 0 || amountXp > 0) {
        winnerPayouts.push({ entryId: p.entryId, userId: p.userId, rank: p.rank, amountP, amountXp });
      }
    }
  } else {
    for (const alloc of rankedAllocations) {
      const qualifiesForSoloTarget =
        modeFormat !== 'solo_pve_ladder' ||
        soloTargetScore <= 0 ||
        (alloc.entry.server_score !== null &&
          alloc.entry.server_score !== undefined &&
          Number(alloc.entry.server_score) >= soloTargetScore);
      if ((alloc.prizeP > 0 || alloc.prizeXp > 0) && qualifiesForSoloTarget) {
        winnerPayouts.push({
          entryId: String(alloc.entry.id),
          userId: String(alloc.entry.user_id),
          rank: alloc.rank,
          amountP: alloc.prizeP,
          amountXp: alloc.prizeXp,
        });
      }
    }
  }

  const paidP = winnerPayouts.reduce((sum, p) => sum + p.amountP, 0);
  const subsidyUsedP = Math.max(0, paidP - totalPrizeShareCollectedP);

  // CRITICAL CHRONOLOGICAL AUDIT ORDER:
  // 1. Pay guaranteed fixed prizes from pre-funded Arena -> Users (`arena_payout`) FIRST
  // 2. Release held entry fees from Arena Held -> Arena (`arena_escrow_release`) SECOND
  // 3. Sweep platform fee Pz = SUM(fee_share_p) from Arena -> Reserve (`arena_rake`) THIRD
  // Milestone surplus (totalPrizeShareCollectedP - paidP, if positive) remains in the Arena pool.
  // XP-only rows (amountP === 0) are excluded from P treasury finance transfers.
  const finResult = await settleArenaMatchFinance({
    platformId,
    matchId: tournamentId,
    totalHeldP,
    payouts: winnerPayouts
      .filter((w) => w.amountP > 0)
      .map((w) => ({ userId: w.userId, amountP: w.amountP })),
    rakeP: totalFeeShareP,
    note: note || `Arena room settled (${activeTable.label})`,
    staffId: staffId ?? null,
  });

  // Credit winner wallets & XP in platform_users ledger
  const winnerMap = new Map<string, { rank: number; prizeP: number; prizeXp: number; ledgerId: string }>();
  for (let i = 0; i < winnerPayouts.length; i++) {
    const w = winnerPayouts[i];
    const prizeTx = await executeAtomicLedgerMutation({
      platformId,
      userId: w.userId,
      txType: 'arena_prize',
      amount: w.amountP,
      xpDelta: w.amountXp,
      referenceType: 'arena_tournament',
      referenceId: tournamentId,
      idempotencyKey: `arena_prize_${tournamentId}_${w.entryId}_${i}`,
      metadata: {
        tournamentId,
        entryId: w.entryId,
        rank: w.rank,
        tableLabel: activeTable.label,
        prizeP: w.amountP,
        prizeXp: w.amountXp,
      },
    });
    winnerMap.set(w.entryId, {
      rank: w.rank,
      prizeP: w.amountP,
      prizeXp: w.amountXp,
      ledgerId: prizeTx.id,
    });
  }

  // Award Arena rank badges for qualifying settled entrants
  const badgeAwards = rankedAllocations.filter((alloc) => {
    if (!alloc.badgeKey) return false;
    return (
      modeFormat !== 'solo_pve_ladder' ||
      soloTargetScore <= 0 ||
      (alloc.entry.server_score !== null &&
        alloc.entry.server_score !== undefined &&
        Number(alloc.entry.server_score) >= soloTargetScore)
    );
  });
  if (badgeAwards.length > 0) {
    const { awardUserBadge } = await import('./publicProfiles.ts');
    for (const alloc of badgeAwards) {
      await awardUserBadge({
        platformId,
        userId: String(alloc.entry.user_id),
        badgeKey: alloc.badgeKey!,
        sourceTypeFallback: 'arena',
        metadata: { tournamentId, rank: alloc.rank },
      });
    }
  }

  const now = new Date().toISOString();
  for (let idx = 0; idx < entries.length; idx++) {
    const eId = String(entries[idx].id);
    const win = winnerMap.get(eId);
    const computedRank = rankByEntryId.get(eId) ?? idx + 1;
    await db.prepare(`
      UPDATE arena_entries
      SET status = 'settled',
          final_rank = ?,
          prize_awarded_p = ?,
          xp_awarded = ?,
          settlement_ledger_id = COALESCE(?, settlement_ledger_id)
      WHERE id = ? AND platform_id = ?
    `).run(
      win?.rank ?? computedRank,
      win?.prizeP ?? 0,
      win?.prizeXp ?? 0,
      win?.ledgerId ?? null,
      eId,
      platformId
    );
  }

  await db.prepare(`
    UPDATE arena_tournaments
    SET status = 'settled',
        settled_at = ?,
        total_prizes_paid_p = ?,
        platform_fee_swept_p = ?,
        arena_subsidy_used_p = ?
    WHERE id = ? AND platform_id = ?
  `).run(now, finResult.paidP, finResult.rakeP, subsidyUsedP, tournamentId, platformId);

  const updatedRow = (await db
    .prepare(`
      SELECT t.*, g.title AS game_title, g.engine_type, g.engine_ready, g.engine_version, m.title AS mode_title, m.format AS mode_format,
             et.tier_label, et.entry_fee_p
      FROM arena_tournaments t
      JOIN arena_games g ON g.id = t.game_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE t.id = ?
    `)
    .get(tournamentId)) as Record<string, unknown>;

  const gameTitle = String(updatedRow.game_title ?? '');
  const settledModeFormat = String(updatedRow.mode_format ?? modeFormat);
  for (let idx = 0; idx < entries.length; idx++) {
    const eId = String(entries[idx].id);
    const eRank = winnerMap.get(eId)?.rank ?? rankByEntryId.get(eId) ?? idx + 1;
    if (eRank === 1) {
      await checkAndEmitArenaWinStreak({
        platformId,
        userId: String(entries[idx].user_id),
        tournamentId,
        gameTitle,
        modeFormat: settledModeFormat,
      });
    }
  }

  return {
    tournament: mapTournamentRow(updatedRow),
    paidP: finResult.paidP,
    releasedP: finResult.releasedP,
    rakeP: finResult.rakeP,
    subsidyUsedP,
  };
}

export async function reviewArenaReplay(params: {
  platformId: string;
  replayId: string;
  decision: 'approve' | 'void';
  note: string;
  staffId: string;
}): Promise<ArenaReplayRecord> {
  const { platformId, replayId, decision, note, staffId } = params;
  const rpRow = (await db
    .prepare(`SELECT * FROM arena_replays WHERE platform_id = ? AND id = ?`)
    .get(platformId, replayId)) as Record<string, unknown> | undefined;

  if (!rpRow) {
    throw new ArenaCoreError(404, 'REPLAY_NOT_FOUND', 'Replay review item not found.');
  }

  const nextReviewStatus: ArenaReplayReviewStatus = decision === 'approve' ? 'staff_approved' : 'staff_voided';
  const nextEntryStatus: ArenaEntryStatus = decision === 'approve' ? 'verified' : 'forfeited';
  const now = new Date().toISOString();
  await db.prepare(`
    UPDATE arena_replays
    SET review_status = ?, reviewed_by = ?, review_note = ?, reviewed_at = ?
    WHERE platform_id = ? AND id = ?
  `).run(nextReviewStatus, staffId, (note || '').trim(), now, platformId, replayId);

  await db.prepare(`
    UPDATE arena_entries
    SET status = ?
    WHERE platform_id = ? AND id = ?
  `).run(nextEntryStatus, platformId, String(rpRow.entry_id));
  const tournamentId = String(rpRow.tournament_id);
  const gov = await getArenaGovernance(platformId);

  if (gov.autoSettleAfterReplayReview) {
    const remainingHeldReplays = (await db
      .prepare(`SELECT COUNT(*) AS count FROM arena_replays WHERE platform_id = ? AND tournament_id = ? AND review_status = 'held_for_staff'`)
      .get(platformId, tournamentId)) as { count: number | string };

    if (Number(remainingHeldReplays?.count ?? 0) === 0) {
      const tRow = (await db
        .prepare(`SELECT * FROM arena_tournaments WHERE platform_id = ? AND id = ?`)
        .get(platformId, tournamentId)) as Record<string, unknown> | undefined;

      if (tRow && tRow.status !== 'settled' && tRow.status !== 'cancelled_refunded') {
        const snap = safeParseJson<Record<string, unknown>>(tRow.snapshot_config_json, {});
        const snapMode = (snap.mode ?? {}) as Record<string, unknown>;
        const deadlineMs = tRow.submission_deadline_at ? Date.parse(String(tRow.submission_deadline_at)) : NaN;
        const graceCutoffMs = Number.isFinite(deadlineMs) ? deadlineMs + gov.extraGraceBufferSec * 1000 : NaN;
        const deadlinePassed = Number.isFinite(graceCutoffMs) && Date.now() >= graceCutoffMs;

        if (deadlinePassed || String(tRow.status) === 'flagged_hold') {
          try {
            await finalizeExpiredRoomCore(platformId, tRow, gov, staffId);
          } catch {
            // Keep replay review successful even if room settlement remains blocked
          }
        } else if (
          (snapMode.earlyCapBehavior === 'settle_immediately' || snapMode.format === 'solo_pve_ladder') &&
          Number(tRow.entrants_count ?? 0) >= Number(tRow.max_entrants ?? 0)
        ) {
          const pendingEntries = (await db
            .prepare(`SELECT COUNT(*) AS count FROM arena_entries WHERE platform_id = ? AND tournament_id = ? AND status IN ('held', 'playing', 'flagged_review')`)
            .get(platformId, tournamentId)) as { count: number | string };
          if (Number(pendingEntries?.count ?? 0) === 0) {
            try {
              await settleArenaTournamentCore({
                platformId,
                tournamentId,
                staffId,
                note: 'Auto-settled after final replay review (Early Cap Reached)',
              });
            } catch {
              // Keep replay review successful
            }
          }
        }
      }
    }
  }

  const updated = (await db
    .prepare(`
      SELECT rp.*, u.username, COALESCE(r.risk_score, 0) AS risk_score,
             t.title AS tournament_title, t.snapshot_config_json, t.deterministic_seed,
             g.title AS game_title, g.engine_type,
             e.entry_fee_p
      FROM arena_replays rp
      JOIN arena_entries e ON e.id = rp.entry_id
      JOIN arena_tournaments t ON t.id = rp.tournament_id
      JOIN arena_games g ON g.id = t.game_id
      JOIN platform_users u ON u.id = rp.user_id AND u.platform_id = rp.platform_id
      LEFT JOIN user_risk_profiles r ON r.platform_id = rp.platform_id AND r.user_id = rp.user_id
      WHERE rp.id = ?
    `)
    .get(replayId)) as Record<string, unknown>;

  return mapReplayRow(updated, gov.minInputIntervalMs);
}

async function finalizeExpiredRoomCore(
  platformId: string,
  tRow: Record<string, unknown>,
  gov: ArenaGovernanceSettings,
  staffId?: string | null
): Promise<ArenaSweepRoomOutcome> {
  const tournamentId = String(tRow.id);
  const title = String(tRow.title ?? tournamentId);
  const nowIso = new Date().toISOString();

  // Step 1: Close any unsubmitted 'playing' entries according to expiredPlayingEntryPolicy
  const playingEntries = (await db
    .prepare(`SELECT id, user_id, checkpoint_moves_json FROM arena_entries WHERE platform_id = ? AND tournament_id = ? AND status = 'playing'`)
    .all(platformId, tournamentId)) as Array<{ id: string; user_id: string; checkpoint_moves_json: string }>;

  for (const pe of playingEntries) {
    if (gov.expiredPlayingEntryPolicy === 'forfeit') {
      await db.prepare(`
        UPDATE arena_entries
        SET status = 'forfeited', submitted_at = COALESCE(submitted_at, ?)
        WHERE id = ? AND platform_id = ? AND status = 'playing'
      `).run(nowIso, pe.id, platformId);
    } else {
      const savedMoves = sanitizeMovesArray(safeParseJson<unknown[]>(pe.checkpoint_moves_json, []));
      try {
        await submitArenaEntrySession({
          platformId,
          userId: pe.user_id,
          entryId: pe.id,
          moves: savedMoves,
          finishReason: 'timeout',
        });
      } catch {
        // Ignore if entry transitioned concurrently
      }
    }
  }

  // Step 2: Hold room if any replay requires manual staff review
  const heldReplaysRow = (await db
    .prepare(`SELECT COUNT(*) AS count FROM arena_replays WHERE platform_id = ? AND tournament_id = ? AND review_status = 'held_for_staff'`)
    .get(platformId, tournamentId)) as { count: number | string };

  if (Number(heldReplaysRow?.count ?? 0) > 0) {
    await db.prepare(`
      UPDATE arena_tournaments
      SET status = 'flagged_hold'
      WHERE id = ? AND platform_id = ? AND status NOT IN ('settled', 'cancelled_refunded')
    `).run(tournamentId, platformId);

    return {
      tournamentId,
      title,
      outcome: 'flagged_hold',
      reason: `${Number(heldReplaysRow?.count ?? 0)} held replay(s) awaiting staff review`,
    };
  }

  // Step 3: Evaluate entrants & mode under-minimum policy
  const nonRefunded = (await db
    .prepare(`
      SELECT id, status, entry_fee_p
      FROM arena_entries
      WHERE platform_id = ? AND tournament_id = ? AND status != 'refunded'
    `)
    .all(platformId, tournamentId)) as Array<{ id: string; status: string; entry_fee_p: number }>;

  if (nonRefunded.length === 0) {
    await db.prepare(`
      UPDATE arena_tournaments
      SET status = 'cancelled_refunded', settled_at = COALESCE(settled_at, ?)
      WHERE id = ? AND platform_id = ?
    `).run(nowIso, tournamentId, platformId);

    return {
      tournamentId,
      title,
      outcome: 'cancelled_empty',
      entrantsCount: 0,
      reason: 'Expired with 0 entrants',
    };
  }

  const snap = safeParseJson<Record<string, unknown>>(tRow.snapshot_config_json, {});
  const snapMode = (snap.mode ?? {}) as Record<string, unknown>;
  const minEntrants = Math.max(1, Number(snapMode.minEntrants ?? tRow.min_entrants ?? 2));
  const underMinimumPolicy = String(snapMode.underMinimumPolicy ?? 'auto_refund_cancel');
  const activeValidEntrants = nonRefunded.filter((e) => e.status !== 'forfeited').length;

  if (activeValidEntrants < minEntrants && underMinimumPolicy === 'auto_refund_cancel') {
    const refundRes = await cancelAndRefundArenaTournament({
      platformId,
      tournamentId,
      reason: 'Auto 100% Refund (Minimum entrants not reached by room deadline)',
      staffId: staffId || 'system_sweeper',
    });
    return {
      tournamentId,
      title,
      outcome: 'refunded',
      refundedP: refundRes.refundedTotalP,
      entrantsCount: nonRefunded.length,
      reason: `${activeValidEntrants}/${minEntrants} valid entrants; auto-refunded 100%`,
    };
  }

  try {
    const settleRes = await settleArenaTournamentCore({
      platformId,
      tournamentId,
      staffId: staffId ?? null,
      note: staffId ? 'Deadline sweep settlement (Staff Triggered)' : 'Auto-settled at room deadline',
    });
    return {
      tournamentId,
      title,
      outcome: 'settled',
      paidP: settleRes.paidP,
      entrantsCount: nonRefunded.length,
      reason: activeValidEntrants < minEntrants ? 'Under-minimum sponsored & settled' : 'Settled at deadline',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Settlement failed';
    await db.prepare(`
      UPDATE arena_tournaments
      SET status = 'flagged_hold'
      WHERE id = ? AND platform_id = ? AND status NOT IN ('settled', 'cancelled_refunded')
    `).run(tournamentId, platformId);

    return {
      tournamentId,
      title,
      outcome: 'error',
      entrantsCount: nonRefunded.length,
      reason: message,
    };
  }
}

export async function sweepExpiredArenaTournaments(params: {
  platformId: string;
  staffId?: string | null;
  ignoreAutoDisabled?: boolean;
}): Promise<ArenaSweepSummary> {
  const { platformId, staffId = null, ignoreAutoDisabled = false } = params;
  await ensureArenaDefaults(platformId);
  const gov = await getArenaGovernance(platformId);
  const sweptAt = new Date().toISOString();

  if (!ignoreAutoDisabled && !gov.autoSettleExpiredRooms) {
    return {
      platformId,
      sweptAt,
      checkedCount: 0,
      settledCount: 0,
      refundedCount: 0,
      cancelledEmptyCount: 0,
      heldCount: 0,
      errorCount: 0,
      outcomes: [],
    };
  }

  // Pause automatic room settlement while active maintenance is underway (deadlines shift on resume)
  if (!ignoreAutoDisabled) {
    const maint = await getPlatformMaintenanceStateById(platformId);
    if (maint.phase === 'active') {
      return {
        platformId,
        sweptAt,
        checkedCount: 0,
        settledCount: 0,
        refundedCount: 0,
        cancelledEmptyCount: 0,
        heldCount: 0,
        errorCount: 0,
        outcomes: [],
      };
    }
  }

  const candidateRows = (await db
    .prepare(`
      SELECT *
      FROM arena_tournaments
      WHERE platform_id = ?
        AND status IN ('open', 'countdown', 'in_progress', 'settling', 'flagged_hold')
        AND submission_deadline_at IS NOT NULL
      ORDER BY submission_deadline_at ASC
    `)
    .all(platformId)) as Array<Record<string, unknown>>;

  const nowMs = Date.now();
  const extraBufferMs = gov.extraGraceBufferSec * 1000;
  const outcomes: ArenaSweepRoomOutcome[] = [];
  let checkedCount = 0;
  let settledCount = 0;
  let refundedCount = 0;
  let cancelledEmptyCount = 0;
  let heldCount = 0;
  let errorCount = 0;

  for (const tRow of candidateRows) {
    const deadlineMs = Date.parse(String(tRow.submission_deadline_at));
    if (!Number.isFinite(deadlineMs)) continue;
    if (nowMs < deadlineMs + extraBufferMs) continue;

    checkedCount += 1;
    const outcome = await finalizeExpiredRoomCore(platformId, tRow, gov, staffId);
    outcomes.push(outcome);

    if (outcome.outcome === 'settled') settledCount += 1;
    else if (outcome.outcome === 'refunded') refundedCount += 1;
    else if (outcome.outcome === 'cancelled_empty') cancelledEmptyCount += 1;
    else if (outcome.outcome === 'flagged_hold') heldCount += 1;
    else if (outcome.outcome === 'error') errorCount += 1;
  }

  return {
    platformId,
    sweptAt,
    checkedCount,
    settledCount,
    refundedCount,
    cancelledEmptyCount,
    heldCount,
    errorCount,
    outcomes,
  };
}

let arenaSweepTimer: ReturnType<typeof setInterval> | null = null;
let arenaSweepRunning = false;
const lastSweepAtByPlatform = new Map<string, number>();

export function startArenaAutoSweepWorker(): void {
  if (arenaSweepTimer) return;

  const runTick = async () => {
    if (arenaSweepRunning) return;
    arenaSweepRunning = true;
    try {
      const platforms = (await db
        .prepare(`SELECT id FROM platforms WHERE is_active = 1`)
        .all()) as Array<{ id: string }>;

      const nowMs = Date.now();
      for (const plat of platforms) {
        try {
          const gov = await getArenaGovernance(plat.id);
          if (!gov.autoSettleExpiredRooms) continue;
          const maint = await getPlatformMaintenanceStateById(plat.id);
          if (maint.phase === 'active') continue;
          const lastRunMs = lastSweepAtByPlatform.get(plat.id) ?? 0;
          if (nowMs - lastRunMs < gov.sweepIntervalSec * 1000) continue;

          lastSweepAtByPlatform.set(plat.id, nowMs);
          const summary = await sweepExpiredArenaTournaments({
            platformId: plat.id,
            staffId: null,
            ignoreAutoDisabled: false,
          });
          if (summary.checkedCount > 0) {
            console.log(
              `[Arena Auto-Sweep:${plat.id}] checked=${summary.checkedCount} settled=${summary.settledCount} refunded=${summary.refundedCount} empty=${summary.cancelledEmptyCount} held=${summary.heldCount} errors=${summary.errorCount}`
            );
          }
        } catch (err) {
          console.error(`[Arena Auto-Sweep:${plat.id}] error:`, err);
        }
      }
    } catch (err) {
      console.error('[Arena Auto-Sweep] tick error:', err);
    } finally {
      arenaSweepRunning = false;
    }
  };

  arenaSweepTimer = setInterval(() => {
    void runTick();
  }, 10_000);
  if (typeof arenaSweepTimer.unref === 'function') {
    arenaSweepTimer.unref();
  }
}

export async function setArenaGlobalKillSwitch(params: {
  platformId: string;
  paused: boolean;
  refundUnstartedLobbies?: boolean;
  staffId: string;
}): Promise<{
  governance: ArenaGovernanceSettings;
  cancelledRoomsCount: number;
  refundedTotalP: number;
}> {
  const { platformId, paused, refundUnstartedLobbies, staffId } = params;
  const governance = await saveArenaGovernance(platformId, { globalKillSwitchPaused: paused }, staffId);

  let cancelledRoomsCount = 0;
  let refundedTotalP = 0;

  if (paused && refundUnstartedLobbies) {
    const unsettled = (await db
      .prepare(`SELECT id FROM arena_tournaments WHERE platform_id = ? AND status NOT IN ('settled', 'cancelled_refunded')`)
      .all(platformId)) as Array<{ id: string }>;

    for (const room of unsettled) {
      const res = await cancelAndRefundArenaTournament({
        platformId,
        tournamentId: room.id,
        reason: 'Global Arena Kill-Switch Emergency Refund',
        staffId,
      });
      cancelledRoomsCount += 1;
      refundedTotalP += res.refundedTotalP;
    }
  }

  return { governance, cancelledRoomsCount, refundedTotalP };
}

export async function getUserArenaOverview(platformId: string, userId?: string | null): Promise<UserArenaOverview> {
  await ensureArenaDefaults(platformId);

  if (userId) {
    await finalizeExpiredPlayingEntries(platformId, userId);
  }

  const platRow = (await db
    .prepare(`SELECT currency_symbol FROM platforms WHERE id = ?`)
    .get(platformId)) as { currency_symbol?: string } | undefined;
  const currencySymbol = platRow?.currency_symbol || 'P';

  const gov = await getArenaGovernance(platformId);
  const arenaPoolP = await getCurrentArenaPoolBalance(platformId);

  const games = (
    (await db
      .prepare(`SELECT * FROM arena_games WHERE platform_id = ? AND is_active = 1 ORDER BY sort_order ASC`)
      .all(platformId)) as Array<Record<string, unknown>>
  ).map(mapGameRow);

  const modes = (
    (await db
      .prepare(`SELECT * FROM arena_modes WHERE platform_id = ? AND is_active = 1 AND COALESCE(is_archived, 0) = 0 ORDER BY min_entrants ASC, window_duration_sec ASC`)
      .all(platformId)) as Array<Record<string, unknown>>
  ).map(mapModeRow);
  const modeById = new Map(modes.map((m) => [m.id, m]));

  const tiers = (
    (await db
      .prepare(`SELECT * FROM arena_entry_tiers WHERE platform_id = ? AND is_active = 1 AND COALESCE(is_archived, 0) = 0 ORDER BY entry_fee_p ASC`)
      .all(platformId)) as Array<Record<string, unknown>>
  ).map((tr) => mapTierRow(tr, modeById.get(String(tr.mode_id)), arenaPoolP));

  const tournaments = (
    (await db
      .prepare(`
        SELECT t.*, g.title AS game_title, g.engine_type, g.engine_ready, g.engine_version, m.title AS mode_title, m.format AS mode_format,
               et.tier_label, et.entry_fee_p
        FROM arena_tournaments t
        JOIN arena_games g ON g.id = t.game_id
        JOIN arena_modes m ON m.id = t.mode_id
        JOIN arena_entry_tiers et ON et.id = t.tier_id
        WHERE t.platform_id = ? AND t.status IN ('open', 'countdown', 'in_progress')
        ORDER BY t.created_at DESC
        LIMIT 50
      `)
      .all(platformId)) as Array<Record<string, unknown>>
  ).map(mapTournamentRow);

  const legalDocsRaw = await getLatestPublishedLegalDocs(platformId);
  const acceptedDocIds = new Set<string>();
  let myEntries: ArenaEntryRecord[] = [];
  let matchesEntered = 0;
  let totalPrizesWonP = 0;
  let activeHeldEntriesP = 0;
  let winsCount = 0;

  let totalXpWon = 0;
  let totalEntryFeesP = 0;
  let bestScore: number | null = null;
  let moveAccuracyPct: number | null = null;

  if (userId) {
    const accRows = (await db
      .prepare(`SELECT doc_id FROM arena_legal_acceptances WHERE platform_id = ? AND user_id = ?`)
      .all(platformId, userId)) as Array<{ doc_id: string }>;
    accRows.forEach((a) => acceptedDocIds.add(String(a.doc_id)));

    const entryRows = (await db
      .prepare(`
        SELECT e.*, t.title AS tournament_title, t.status AS tournament_status, t.snapshot_config_json, t.game_id, t.mode_id, t.tier_id,
               g.title AS game_title, g.engine_type, g.engine_ready, m.title AS mode_title, m.format AS mode_format, et.tier_label
        FROM arena_entries e
        JOIN arena_tournaments t ON t.id = e.tournament_id
        JOIN arena_games g ON g.id = t.game_id
        JOIN arena_modes m ON m.id = t.mode_id
        JOIN arena_entry_tiers et ON et.id = t.tier_id
        WHERE e.platform_id = ? AND e.user_id = ?
        ORDER BY e.created_at DESC
        LIMIT 50
      `)
      .all(platformId, userId)) as Array<Record<string, unknown>>;

    myEntries = entryRows.map(mapEntryRow);
    const activeEntries = myEntries.filter((e) => e.status !== 'refunded');
    matchesEntered = activeEntries.length;
    totalPrizesWonP = activeEntries.reduce((sum, e) => sum + e.prizeAwardedP, 0);
    totalXpWon = activeEntries.reduce((sum, e) => sum + Number(e.xpAwarded ?? 0), 0);
    totalEntryFeesP = activeEntries.reduce((sum, e) => sum + e.entryFeeP, 0);
    activeHeldEntriesP = activeEntries
      .filter((e) => ['held', 'playing', 'submitted', 'verified', 'flagged_review'].includes(e.status))
      .reduce((sum, e) => sum + e.entryFeeP, 0);
    winsCount = activeEntries.filter((e) => e.prizeAwardedP > 0 || Number(e.xpAwarded ?? 0) > 0).length;

    const scoredEntries = activeEntries.filter((e) => e.serverScore !== null);
    if (scoredEntries.length > 0) {
      bestScore = Math.max(...scoredEntries.map((e) => Number(e.serverScore ?? 0)));
    }

    const replayRows = (await db
      .prepare(`SELECT replay_summary_json FROM arena_replays WHERE platform_id = ? AND user_id = ?`)
      .all(platformId, userId)) as Array<{ replay_summary_json: string }>;
    let validMoves = 0;
    let totalMoves = 0;
    for (const rr of replayRows) {
      const s = safeParseJson<Record<string, unknown>>(rr.replay_summary_json, {});
      validMoves += Number(s.validMoves ?? 0);
      totalMoves += Number(s.totalMoves ?? 0);
    }
    if (totalMoves > 0) {
      moveAccuracyPct = Math.round((validMoves / totalMoves) * 1000) / 10;
    }
  }

  const legalDocs = legalDocsRaw.map((doc) => ({
    ...doc,
    acceptedByUser: acceptedDocIds.has(doc.id),
  }));

  const pendingConsentDocs = legalDocs
    .filter((d) => d.requireReconsent && !d.acceptedByUser && (d.docType === 'master_terms' || d.docType === 'eula'))
    .map((d) => ({
      docId: d.id,
      docType: d.docType,
      version: d.version,
      title: d.title,
    }));

  return {
    platformId,
    currencySymbol,
    pPerGbp: P_PER_GBP,
    globalKillSwitchPaused: gov.globalKillSwitchPaused,
    stats: {
      matchesEntered,
      totalPrizesWonP,
      activeHeldEntriesP,
      winRatePct: matchesEntered > 0 ? Math.round((winsCount / matchesEntered) * 1000) / 10 : 0,
      totalXpWon,
      totalEntryFeesP,
      netP: totalPrizesWonP - totalEntryFeesP,
      bestScore,
      moveAccuracyPct,
    },
    games,
    modes,
    tiers,
    tournaments,
    myEntries,
    legalDocs,
    pendingConsentDocs,
  };
}

export async function getArenaHallOfFame(platformId: string, currentUserId: string) {
  const platRow = (await db
    .prepare(`SELECT currency_symbol FROM platforms WHERE id = ?`)
    .get(platformId)) as { currency_symbol?: string } | undefined;
  const currencySymbol = platRow?.currency_symbol || 'P';

  const rows = (await db
    .prepare(`
      SELECT
        u.id AS user_id,
        u.username,
        COALESCE(u.public_profile_enabled, 1) AS public_profile_enabled,
        u.level,
        COUNT(e.id) AS matches_played,
        COALESCE(SUM(CASE WHEN e.status = 'settled' AND (e.prize_awarded_p > 0 OR COALESCE(e.xp_awarded, 0) > 0) THEN 1 ELSE 0 END), 0) AS wins,
        COALESCE(SUM(CASE WHEN e.status = 'settled' THEN 1 ELSE 0 END), 0) AS settled_count,
        COALESCE(SUM(e.prize_awarded_p), 0) AS total_prizes_won_p,
        COALESCE(SUM(COALESCE(e.xp_awarded, 0)), 0) AS total_xp_won,
        MAX(e.server_score) AS best_score,
        MAX(e.tie_breaker_primary) AS best_multiplier
      FROM arena_entries e
      JOIN platform_users u ON u.id = e.user_id
      WHERE e.platform_id = ? AND e.status != 'refunded'
      GROUP BY u.id, u.username, u.public_profile_enabled, u.level
      ORDER BY total_prizes_won_p DESC, total_xp_won DESC, wins DESC, best_score DESC
      LIMIT 50
    `)
    .all(platformId)) as Array<{
      user_id: string;
      username: string;
      public_profile_enabled: number;
      level: number;
      matches_played: number;
      wins: number;
      settled_count: number;
      total_prizes_won_p: number;
      total_xp_won: number;
      best_score: number | null;
      best_multiplier: number | null;
    }>;

  const entries = rows.map((r, idx) => {
    const settled = Number(r.settled_count ?? 0);
    const wins = Number(r.wins ?? 0);
    return {
      rank: idx + 1,
      userId: String(r.user_id),
      username: String(r.username ?? 'Player'),
      publicProfileEnabled: Boolean(r.public_profile_enabled ?? 1),
      level: Number(r.level ?? 1),
      matchesPlayed: Number(r.matches_played ?? 0),
      wins,
      winRatePct: settled > 0 ? Math.round((wins / settled) * 1000) / 10 : 0,
      totalPrizesWonP: Number(r.total_prizes_won_p ?? 0),
      totalXpWon: Number(r.total_xp_won ?? 0),
      bestScore: r.best_score !== null && r.best_score !== undefined ? Number(r.best_score) : null,
      bestMultiplier:
        r.best_multiplier !== null && r.best_multiplier !== undefined ? Number(r.best_multiplier) : null,
      isUser: String(r.user_id) === currentUserId,
    };
  });

  const meIdx = entries.findIndex((e) => e.isUser);
  const me = meIdx >= 0 ? entries[meIdx] : null;

  return {
    currencySymbol,
    entries,
    userRank: {
      global: meIdx >= 0 ? `#${meIdx + 1}` : 'Unranked',
      matchesPlayed: me?.matchesPlayed ?? 0,
      wins: me?.wins ?? 0,
      totalPrizesWonP: me?.totalPrizesWonP ?? 0,
      totalXpWon: me?.totalXpWon ?? 0,
      bestScore: me?.bestScore ?? null,
    },
  };
}

function resolveSnapshotTileBlitzRules(
  snapshotConfig: Record<string, unknown>,
  govMinIntervalMs: number
): TileBlitzRules {
  const gameSnap = (snapshotConfig?.game ?? {}) as Record<string, unknown>;
  const modeSnap = (snapshotConfig?.mode ?? {}) as Record<string, unknown>;
  const defaultRules =
    gameSnap.defaultRules && typeof gameSnap.defaultRules === 'object'
      ? (gameSnap.defaultRules as Record<string, unknown>)
      : {};
  const ruleOverrides =
    modeSnap.ruleOverrides && typeof modeSnap.ruleOverrides === 'object'
      ? (modeSnap.ruleOverrides as Record<string, unknown>)
      : {};
  return normalizeTileBlitzRules(defaultRules, ruleOverrides, govMinIntervalMs);
}

function sanitizeMovesArray(rawMoves: unknown): TileBlitzMove[] {
  if (!Array.isArray(rawMoves)) return [];
  const clean: TileBlitzMove[] = [];
  const limit = Math.min(rawMoves.length, 5000);
  for (let i = 0; i < limit; i++) {
    const raw = rawMoves[i];
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const type = rec.type === 'tap' ? 'tap' : 'swap';
    const r1 = Math.trunc(Number(rec.r1));
    const c1 = Math.trunc(Number(rec.c1));
    const elapsedMs = Math.max(0, Math.trunc(Number(rec.elapsedMs ?? 0)));
    if (!Number.isFinite(r1) || !Number.isFinite(c1) || !Number.isFinite(elapsedMs)) continue;

    if (type === 'swap') {
      const r2 = Math.trunc(Number(rec.r2));
      const c2 = Math.trunc(Number(rec.c2));
      if (!Number.isFinite(r2) || !Number.isFinite(c2)) continue;
      clean.push({ type, r1, c1, r2, c2, elapsedMs });
    } else {
      clean.push({ type, r1, c1, elapsedMs });
    }
  }
  return clean;
}

export async function getTournamentLeaderboardWithMeta(params: {
  platformId: string;
  tournamentId: string;
  currentUserId?: string | null;
}): Promise<{ leaderboard: ArenaLeaderboardRow[]; tournament: ArenaLeaderboardRoomMeta }> {
  const { platformId, tournamentId, currentUserId } = params;
  const tRow = (await db
    .prepare(`
      SELECT t.id, t.snapshot_config_json, t.status, t.registration_closes_at, t.submission_deadline_at,
             t.countdown_starts_at, t.settled_at, m.format AS mode_format
      FROM arena_tournaments t
      LEFT JOIN arena_modes m ON m.id = t.mode_id
      WHERE t.platform_id = ? AND t.id = ?
    `)
    .get(platformId, tournamentId)) as
    | {
        id: string;
        snapshot_config_json: string;
        status: string;
        registration_closes_at: string | null;
        submission_deadline_at: string | null;
        countdown_starts_at: string | null;
        settled_at: string | null;
        mode_format: string | null;
      }
    | undefined;

  if (!tRow) {
    throw new ArenaCoreError(404, 'TOURNAMENT_NOT_FOUND', 'Competition room not found.');
  }

  const snap = safeParseJson<Record<string, unknown>>(tRow.snapshot_config_json, {});
  const snapGame = (snap.game ?? {}) as Record<string, unknown>;
  const snapMode = (snap.mode ?? {}) as Record<string, unknown>;
  const engineType = (snapGame.engineType as ArenaEngineType) || 'tile_blitz';
  const modeFormat = ((tRow.mode_format as ArenaModeFormat | null) ||
    (snapMode.format as ArenaModeFormat | undefined)) as ArenaModeFormat | undefined;

  const rawRows = (await db
    .prepare(`
      SELECT e.*, u.username, COALESCE(u.public_profile_enabled, 1) AS public_profile_enabled
      FROM arena_entries e
      JOIN platform_users u ON u.id = e.user_id AND u.platform_id = e.platform_id
      WHERE e.platform_id = ? AND e.tournament_id = ? AND e.status != 'refunded'
    `)
    .all(platformId, tournamentId)) as Array<Record<string, unknown>>;

  const sorted = sortArenaEntriesForEngine(rawRows, engineType);
  const snapTier = (snap.tier ?? {}) as Record<string, unknown>;
  const basePayouts = normalizeBasePayouts(snapTier.basePayouts);
  const milestoneTables = normalizeMilestones(snapTier.milestoneTables);
  const activeTable = selectActiveMilestoneTable({
    entrantsCount: sorted.filter((r) => r.status !== 'forfeited').length,
    basePayouts,
    milestoneTables,
  });

  const ranked = computeRankedPayoutAllocation(sorted, activeTable.payouts, engineType);

  return {
    leaderboard: ranked.map(({ entry, rank }) => ({
      rank: entry.final_rank !== null && entry.final_rank !== undefined ? Number(entry.final_rank) : rank,
      entryId: String(entry.id),
      userId: String(entry.user_id),
      username: String(entry.username ?? 'Player'),
      publicProfileEnabled: Boolean(entry.public_profile_enabled ?? 1),
      attemptNumber: Number(entry.attempt_number ?? 1),
      status: String(entry.status) as ArenaEntryStatus,
      score: entry.server_score !== null && entry.server_score !== undefined ? Number(entry.server_score) : null,
      peakMultiplier:
        entry.tie_breaker_primary !== null && entry.tie_breaker_primary !== undefined
          ? Number(entry.tie_breaker_primary)
          : null,
      elapsedMs:
        entry.tie_breaker_secondary !== null && entry.tie_breaker_secondary !== undefined
          ? Number(entry.tie_breaker_secondary)
          : null,
      prizeAwardedP: Number(entry.prize_awarded_p ?? 0),
      xpAwarded: Number(entry.xp_awarded ?? 0),
      isCurrentUser: Boolean(currentUserId && String(entry.user_id) === currentUserId),
      submittedAt: entry.submitted_at ? String(entry.submitted_at) : null,
    })),
    tournament: {
      id: String(tRow.id),
      status: String(tRow.status) as ArenaTournamentStatus,
      ...(modeFormat ? { modeFormat } : {}),
      registrationClosesAt: tRow.registration_closes_at ? String(tRow.registration_closes_at) : null,
      submissionDeadlineAt: tRow.submission_deadline_at ? String(tRow.submission_deadline_at) : null,
      countdownStartsAt: tRow.countdown_starts_at ? String(tRow.countdown_starts_at) : null,
      settledAt: tRow.settled_at ? String(tRow.settled_at) : null,
    },
  };
}

export async function getTournamentLeaderboard(params: {
  platformId: string;
  tournamentId: string;
  currentUserId?: string | null;
}): Promise<ArenaLeaderboardRow[]> {
  const res = await getTournamentLeaderboardWithMeta(params);
  return res.leaderboard;
}

export async function finalizeExpiredPlayingEntries(platformId: string, userId: string): Promise<number> {
  const gov = await getArenaGovernance(platformId);
  const playingRows = (await db
    .prepare(`
      SELECT e.*, t.snapshot_config_json, t.deterministic_seed, g.engine_version AS game_engine_version
      FROM arena_entries e
      JOIN arena_tournaments t ON t.id = e.tournament_id
      JOIN arena_games g ON g.id = t.game_id
      WHERE e.platform_id = ? AND e.user_id = ? AND e.status = 'playing'
    `)
    .all(platformId, userId)) as Array<Record<string, unknown>>;

  let finalizedCount = 0;
  const nowMs = Date.now();

  for (const row of playingRows) {
    if (!row.started_at) continue;
    const snap = safeParseJson<Record<string, unknown>>(row.snapshot_config_json, {});
    const rules = resolveSnapshotTileBlitzRules(snap, gov.minInputIntervalMs);
    const startedMs = Date.parse(String(row.started_at));
    if (!Number.isFinite(startedMs)) continue;

    // 5s network grace after countdown expiration before auto-finalizing checkpoint
    if (nowMs - startedMs > rules.durationSec * 1000 + 5000) {
      const savedMoves = sanitizeMovesArray(safeParseJson<unknown[]>(row.checkpoint_moves_json, []));
      try {
        await submitArenaEntrySession({
          platformId,
          userId,
          entryId: String(row.id),
          moves: savedMoves,
          finishReason: 'timeout',
        });
        finalizedCount++;
      } catch {
        // Skip if already processed concurrently
      }
    }
  }

  return finalizedCount;
}

export async function startArenaEntrySession(params: {
  platformId: string;
  userId: string;
  entryId: string;
  clientEngineVersion?: string;
}): Promise<ArenaSessionStateResponse> {
  const { platformId, userId, entryId, clientEngineVersion } = params;
  await ensureArenaDefaults(platformId);

  const gov = await getArenaGovernance(platformId);
  if (gov.globalKillSwitchPaused) {
    throw new ArenaCoreError(409, 'ARENA_PAUSED', 'Challenge Arena is temporarily paused for maintenance.');
  }

  // Auto-close any expired 'playing' session for this user so stale runs never block a new game
  await finalizeExpiredPlayingEntries(platformId, userId);

  const row = (await db
    .prepare(`
      SELECT e.*, t.title AS tournament_title, t.status AS tournament_status, t.snapshot_config_json,
             t.deterministic_seed, t.entrants_count, t.min_entrants, t.max_entrants,
             t.opens_at, t.countdown_starts_at, t.registration_closes_at, t.submission_deadline_at,
             t.settled_at, t.total_held_p, t.total_prizes_paid_p, t.platform_fee_swept_p, t.arena_subsidy_used_p,
             t.created_at AS tournament_created_at, t.game_id, t.mode_id, t.tier_id,
             g.title AS game_title, g.engine_type, g.engine_ready, g.engine_version AS game_engine_version,
             g.is_active AS game_active, g.kill_switch_paused AS game_paused,
             m.title AS mode_title, m.format AS mode_format, et.tier_label, et.entry_fee_p AS tier_entry_fee_p
      FROM arena_entries e
      JOIN arena_tournaments t ON t.id = e.tournament_id
      JOIN arena_games g ON g.id = t.game_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE e.platform_id = ? AND e.id = ? AND e.user_id = ?
    `)
    .get(platformId, entryId, userId)) as Record<string, unknown> | undefined;

  if (!row) {
    throw new ArenaCoreError(404, 'ENTRY_NOT_FOUND', 'Competition entry not found.');
  }

  if (!Boolean(row.engine_ready) || String(row.engine_type) !== 'tile_blitz') {
    throw new ArenaCoreError(409, 'ENGINE_NOT_PLAYABLE', 'This game engine is not yet playable.');
  }

  const snap = safeParseJson<Record<string, unknown>>(row.snapshot_config_json, {});
  const snapGame = (snap.game ?? {}) as Record<string, unknown>;
  const engineVersion = String(snapGame.engineVersion || row.engine_version || row.game_engine_version || TILE_BLITZ_ENGINE_VERSION);

  if (clientEngineVersion && clientEngineVersion.trim() !== engineVersion) {
    throw new ArenaCoreError(
      409,
      'ENGINE_VERSION_MISMATCH',
      `Game version mismatch (client v${clientEngineVersion.trim()} vs room v${engineVersion}). Refresh to load the matching build.`
    );
  }

  const rules = resolveSnapshotTileBlitzRules(snap, gov.minInputIntervalMs);
  const durationMs = rules.durationSec * 1000;
  const currentStatus = String(row.status) as ArenaEntryStatus;

  const tournamentObj = mapTournamentRow({
    ...row,
    id: row.tournament_id,
    title: row.tournament_title,
    status: row.tournament_status,
    entry_fee_p: row.tier_entry_fee_p,
    engine_version: engineVersion,
    created_at: row.tournament_created_at,
  });

  if (['submitted', 'verified', 'flagged_review', 'settled', 'forfeited', 'refunded'].includes(currentStatus)) {
    const leaderboard = await getTournamentLeaderboard({
      platformId,
      tournamentId: String(row.tournament_id),
      currentUserId: userId,
    });
    return {
      entry: mapEntryRow(row),
      tournament: tournamentObj,
      game: {
        id: String(row.game_id),
        title: String(row.game_title),
        engineType: String(row.engine_type) as ArenaEngineType,
        engineVersion,
      },
      rules,
      deterministicSeed: String(row.deterministic_seed),
      durationMs,
      remainingMs: 0,
      serverNowIso: new Date().toISOString(),
      startedAtIso: row.started_at ? String(row.started_at) : new Date().toISOString(),
      savedMoves: sanitizeMovesArray(safeParseJson<unknown[]>(row.checkpoint_moves_json, [])),
      autoFinalized: true,
      leaderboard,
    };
  }

  const nowIso = new Date().toISOString();
  let startedAtIso = row.started_at ? String(row.started_at) : nowIso;

  if (currentStatus === 'held') {
    const maint = await getPlatformMaintenanceStateById(platformId, userId);
    if (maint.phase !== 'normal' && !maint.bypassed) {
      throw new ArenaCoreError(
        503,
        'PLATFORM_MAINTENANCE',
        maint.message || defaultMaintenanceMessage(maint.phase)
      );
    }
    startedAtIso = nowIso;
    await db.prepare(`
      UPDATE arena_entries
      SET status = 'playing',
          started_at = ?,
          engine_version = ?,
          checkpoint_moves_json = '[]',
          checkpoint_updated_at = ?
      WHERE id = ? AND platform_id = ? AND user_id = ?
    `).run(startedAtIso, engineVersion, nowIso, entryId, platformId, userId);

    if (String(row.tournament_status) === 'open') {
      await db.prepare(`UPDATE arena_tournaments SET status = 'in_progress' WHERE id = ? AND platform_id = ? AND status = 'open'`).run(
        String(row.tournament_id),
        platformId
      );
      tournamentObj.status = 'in_progress';
    }
  }

  const updatedEntryRow = (await db
    .prepare(`
      SELECT e.*, t.title AS tournament_title, t.status AS tournament_status, t.snapshot_config_json, t.game_id,
             g.title AS game_title, g.engine_type, g.engine_ready, m.title AS mode_title, m.format AS mode_format, et.tier_label
      FROM arena_entries e
      JOIN arena_tournaments t ON t.id = e.tournament_id
      JOIN arena_games g ON g.id = t.game_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE e.id = ?
    `)
    .get(entryId)) as Record<string, unknown>;

  const elapsedSoFar = Math.max(0, Date.now() - Date.parse(startedAtIso));
  const remainingMs = Math.max(0, durationMs - elapsedSoFar);
  const savedMoves = sanitizeMovesArray(safeParseJson<unknown[]>(updatedEntryRow.checkpoint_moves_json, []));

  return {
    entry: mapEntryRow(updatedEntryRow),
    tournament: tournamentObj,
    game: {
      id: String(row.game_id),
      title: String(row.game_title),
      engineType: String(row.engine_type) as ArenaEngineType,
      engineVersion,
    },
    rules,
    deterministicSeed: String(row.deterministic_seed),
    durationMs,
    remainingMs,
    serverNowIso: nowIso,
    startedAtIso,
    savedMoves,
  };
}

export async function checkpointArenaEntrySession(params: {
  platformId: string;
  userId: string;
  entryId: string;
  moves: unknown[];
  clientEngineVersion?: string;
}): Promise<{ savedCount: number; checkpointUpdatedAt: string; remainingMs: number }> {
  const { platformId, userId, entryId, moves, clientEngineVersion } = params;
  const row = (await db
    .prepare(`
      SELECT e.id, e.status, e.started_at, e.engine_version, t.snapshot_config_json
      FROM arena_entries e
      JOIN arena_tournaments t ON t.id = e.tournament_id
      WHERE e.platform_id = ? AND e.id = ? AND e.user_id = ?
    `)
    .get(platformId, entryId, userId)) as Record<string, unknown> | undefined;

  if (!row) {
    throw new ArenaCoreError(404, 'ENTRY_NOT_FOUND', 'Competition entry not found.');
  }

  const snap = safeParseJson<Record<string, unknown>>(row.snapshot_config_json, {});
  const snapGame = (snap.game ?? {}) as Record<string, unknown>;
  const engineVersion = String(snapGame.engineVersion || row.engine_version || TILE_BLITZ_ENGINE_VERSION);
  if (clientEngineVersion && clientEngineVersion.trim() !== engineVersion) {
    throw new ArenaCoreError(409, 'ENGINE_VERSION_MISMATCH', 'Engine version mismatch.');
  }

  if (String(row.status) !== 'playing') {
    return {
      savedCount: 0,
      checkpointUpdatedAt: new Date().toISOString(),
      remainingMs: 0,
    };
  }

  const gov = await getArenaGovernance(platformId);
  const rules = resolveSnapshotTileBlitzRules(snap, gov.minInputIntervalMs);
  const cleanMoves = sanitizeMovesArray(moves);
  const now = new Date().toISOString();

  await db.prepare(`
    UPDATE arena_entries
    SET checkpoint_moves_json = ?, checkpoint_updated_at = ?
    WHERE id = ? AND platform_id = ? AND user_id = ? AND status = 'playing'
  `).run(JSON.stringify(cleanMoves), now, entryId, platformId, userId);

  const startedMs = row.started_at ? Date.parse(String(row.started_at)) : Date.now();
  const remainingMs = Math.max(0, rules.durationSec * 1000 - Math.max(0, Date.now() - startedMs));

  return {
    savedCount: cleanMoves.length,
    checkpointUpdatedAt: now,
    remainingMs,
  };
}

export async function submitArenaEntrySession(params: {
  platformId: string;
  userId: string;
  entryId: string;
  moves?: unknown[];
  clientReportedScore?: number;
  clientEngineVersion?: string;
  finishReason?: 'completed' | 'leave_early' | 'disconnect' | 'timeout';
}): Promise<ArenaSessionSubmitResponse> {
  const { platformId, userId, entryId, clientReportedScore, clientEngineVersion, finishReason = 'completed' } = params;
  await ensureArenaDefaults(platformId);
  const gov = await getArenaGovernance(platformId);

  const row = (await db
    .prepare(`
      SELECT e.*, t.snapshot_config_json, t.deterministic_seed, t.status AS tournament_status,
             t.entrants_count, t.max_entrants, g.engine_type, g.engine_version AS game_engine_version
      FROM arena_entries e
      JOIN arena_tournaments t ON t.id = e.tournament_id
      JOIN arena_games g ON g.id = t.game_id
      WHERE e.platform_id = ? AND e.id = ? AND e.user_id = ?
    `)
    .get(platformId, entryId, userId)) as Record<string, unknown> | undefined;

  if (!row) {
    throw new ArenaCoreError(404, 'ENTRY_NOT_FOUND', 'Competition entry not found.');
  }

  const tournamentId = String(row.tournament_id);
  const snap = safeParseJson<Record<string, unknown>>(row.snapshot_config_json, {});
  const snapGame = (snap.game ?? {}) as Record<string, unknown>;
  const snapMode = (snap.mode ?? {}) as Record<string, unknown>;
  const engineVersion = String(snapGame.engineVersion || row.engine_version || row.game_engine_version || TILE_BLITZ_ENGINE_VERSION);

  if (clientEngineVersion && clientEngineVersion.trim() !== engineVersion) {
    throw new ArenaCoreError(
      409,
      'ENGINE_VERSION_MISMATCH',
      `Game version mismatch (client v${clientEngineVersion.trim()} vs room v${engineVersion}).`
    );
  }

  // Idempotent return if this entry was already finalized earlier
  const currentStatus = String(row.status) as ArenaEntryStatus;
  if (['submitted', 'verified', 'flagged_review', 'settled'].includes(currentStatus)) {
    const existingReplay = (await db
      .prepare(`SELECT * FROM arena_replays WHERE platform_id = ? AND entry_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(platformId, entryId)) as Record<string, unknown> | undefined;
    const existingSummary = existingReplay
      ? safeParseJson<Record<string, unknown>>(existingReplay.replay_summary_json, {})
      : {};
    const entryObj = mapEntryRow(
      (await db
        .prepare(`
          SELECT e.*, t.title AS tournament_title, t.status AS tournament_status, t.snapshot_config_json, t.game_id,
                 g.title AS game_title, g.engine_type, g.engine_ready, m.title AS mode_title, m.format AS mode_format, et.tier_label
          FROM arena_entries e
          JOIN arena_tournaments t ON t.id = e.tournament_id
          JOIN arena_games g ON g.id = t.game_id
          JOIN arena_modes m ON m.id = t.mode_id
          JOIN arena_entry_tiers et ON et.id = t.tier_id
          WHERE e.id = ?
        `)
        .get(entryId)) as Record<string, unknown>
    );
    const leaderboard = await getTournamentLeaderboard({ platformId, tournamentId, currentUserId: userId });

    return {
      entry: entryObj,
      replay: {
        id: existingReplay ? String(existingReplay.id) : '',
        clientReportedScore: existingReplay ? Number(existingReplay.client_reported_score ?? 0) : Number(entryObj.serverScore ?? 0),
        serverReplayedScore: existingReplay ? Number(existingReplay.server_replayed_score ?? 0) : Number(entryObj.serverScore ?? 0),
        scoreMismatch: existingReplay ? Boolean(existingReplay.score_mismatch) : false,
        minInputIntervalMs: existingReplay ? Number(existingReplay.min_input_interval_ms ?? 0) : 0,
        antiCheatFlags: existingReplay ? safeParseJson<string[]>(existingReplay.anti_cheat_flags_json, []) : [],
        reviewStatus: (existingReplay ? String(existingReplay.review_status) : 'clean') as ArenaReplayReviewStatus,
        peakMultiplier: Number(existingSummary.peakMultiplier ?? entryObj.tieBreakerPrimary ?? 1),
        lastScoreChangeElapsedMs: Number(existingSummary.lastScoreChangeElapsedMs ?? entryObj.tieBreakerSecondary ?? 0),
        maxChain: Number(existingSummary.maxChain ?? 0),
        totalMoves: Number(existingSummary.totalMoves ?? 0),
        validMoves: Number(existingSummary.validMoves ?? 0),
        totalClearedTiles: Number(existingSummary.totalClearedTiles ?? 0),
        reshufflesCount: Number(existingSummary.reshufflesCount ?? 0),
      },
      leaderboard,
      tournamentSettled: String(row.tournament_status) === 'settled',
    };
  }

  if (currentStatus !== 'playing' && currentStatus !== 'held') {
    throw new ArenaCoreError(409, 'ENTRY_NOT_SUBMITTABLE', `Entry in status "${currentStatus}" cannot be submitted.`);
  }

  const rules = resolveSnapshotTileBlitzRules(snap, gov.minInputIntervalMs);
  const checkpointedMoves = sanitizeMovesArray(safeParseJson<unknown[]>(row.checkpoint_moves_json, []));
  const incomingMoves = Array.isArray(params.moves) ? sanitizeMovesArray(params.moves) : [];
  // Prefer whichever log has more verified steps so a late/empty disconnect beacon never wipes earlier checkpoints
  const effectiveMoves = incomingMoves.length >= checkpointedMoves.length ? incomingMoves : checkpointedMoves;

  const sim = replayTileBlitzMoves({
    deterministicSeed: String(row.deterministic_seed),
    engineVersion,
    rules,
    moves: effectiveMoves,
  });

  const reportedScore =
    typeof clientReportedScore === 'number' && Number.isFinite(clientReportedScore)
      ? Math.trunc(clientReportedScore)
      : sim.finalScore;

  const scoreMismatch = reportedScore !== sim.finalScore;
  const anomalyDetected = scoreMismatch || sim.antiCheatFlags.length > 0;
  const holdForStaff = gov.autoHoldAnomalies && anomalyDetected;
  const nextEntryStatus: ArenaEntryStatus = holdForStaff ? 'flagged_review' : 'verified';
  const nextReviewStatus: ArenaReplayReviewStatus = holdForStaff ? 'held_for_staff' : 'clean';
  const now = new Date().toISOString();
  const startedAt = row.started_at ? String(row.started_at) : now;

  const replayId = crypto.randomUUID();
  const replaySummary = {
    finishReason,
    peakMultiplier: sim.peakMultiplier,
    lastScoreChangeElapsedMs: sim.lastScoreChangeElapsedMs,
    maxChain: sim.maxChain,
    totalMoves: sim.totalMoves,
    validMoves: sim.validMoves,
    totalClearedTiles: sim.totalClearedTiles,
    reshufflesCount: sim.reshufflesCount,
  };

  await db.prepare(`
    UPDATE arena_entries
    SET status = ?,
        engine_version = ?,
        server_score = ?,
        tie_breaker_primary = ?,
        tie_breaker_secondary = ?,
        started_at = ?,
        submitted_at = ?,
        checkpoint_moves_json = ?,
        checkpoint_updated_at = ?
    WHERE id = ? AND platform_id = ? AND user_id = ?
  `).run(
    nextEntryStatus,
    engineVersion,
    sim.finalScore,
    sim.peakMultiplier,
    sim.lastScoreChangeElapsedMs,
    startedAt,
    now,
    JSON.stringify(effectiveMoves),
    now,
    entryId,
    platformId,
    userId
  );

  await db.prepare(`
    INSERT INTO arena_replays (
      id, entry_id, tournament_id, platform_id, user_id, engine_version,
      input_log_json, replay_summary_json, client_reported_score, server_replayed_score,
      score_mismatch, min_input_interval_ms, anti_cheat_flags_json, review_status,
      review_note, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
  `).run(
    replayId,
    entryId,
    tournamentId,
    platformId,
    userId,
    engineVersion,
    JSON.stringify(effectiveMoves),
    JSON.stringify(replaySummary),
    reportedScore,
    sim.finalScore,
    scoreMismatch ? 1 : 0,
    sim.minObservedIntervalMs,
    JSON.stringify(sim.antiCheatFlags),
    nextReviewStatus,
    now
  );

  // Auto-settle room immediately if earlyCapBehavior === 'settle_immediately' (or solo_pve_ladder), room reached max_entrants, and no pending entries remain
  let tournamentSettled = false;
  if (
    (snapMode.earlyCapBehavior === 'settle_immediately' || snapMode.format === 'solo_pve_ladder') &&
    Number(row.entrants_count ?? 0) >= Number(row.max_entrants ?? 0)
  ) {
    const remainingPending = (await db
      .prepare(`SELECT COUNT(*) AS count FROM arena_entries WHERE platform_id = ? AND tournament_id = ? AND status IN ('held', 'playing', 'flagged_review')`)
      .get(platformId, tournamentId)) as { count: number | string };
    if (Number(remainingPending?.count ?? 0) === 0) {
      try {
        await settleArenaTournamentCore({
          platformId,
          tournamentId,
          note: snapMode.format === 'solo_pve_ladder' ? 'Auto-settled (Solo Run Verified)' : 'Auto-settled (Early Cap Reached)',
        });
        tournamentSettled = true;
      } catch {
        // Leave for manual/window settlement if anything blocked auto-settle
      }
    }
  }

  const finalEntryRow = (await db
    .prepare(`
      SELECT e.*, t.title AS tournament_title, t.status AS tournament_status, t.snapshot_config_json, t.game_id,
             g.title AS game_title, g.engine_type, g.engine_ready, m.title AS mode_title, m.format AS mode_format, et.tier_label
      FROM arena_entries e
      JOIN arena_tournaments t ON t.id = e.tournament_id
      JOIN arena_games g ON g.id = t.game_id
      JOIN arena_modes m ON m.id = t.mode_id
      JOIN arena_entry_tiers et ON et.id = t.tier_id
      WHERE e.id = ?
    `)
    .get(entryId)) as Record<string, unknown>;

  const leaderboard = await getTournamentLeaderboard({
    platformId,
    tournamentId,
    currentUserId: userId,
  });

  return {
    entry: mapEntryRow(finalEntryRow),
    replay: {
      id: replayId,
      clientReportedScore: reportedScore,
      serverReplayedScore: sim.finalScore,
      scoreMismatch,
      minInputIntervalMs: sim.minObservedIntervalMs,
      antiCheatFlags: sim.antiCheatFlags,
      reviewStatus: nextReviewStatus,
      peakMultiplier: sim.peakMultiplier,
      lastScoreChangeElapsedMs: sim.lastScoreChangeElapsedMs,
      maxChain: sim.maxChain,
      totalMoves: sim.totalMoves,
      validMoves: sim.validMoves,
      totalClearedTiles: sim.totalClearedTiles,
      reshufflesCount: sim.reshufflesCount,
    },
    leaderboard,
    tournamentSettled,
  };
}

