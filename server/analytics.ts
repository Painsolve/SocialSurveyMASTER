import { db } from './db.ts';
import { getPlatformFinanceSnapshot } from './finance.ts';
import { computeLevelStateForXp } from './levels.ts';
import type {
  AdminAnalyticsDailyPoint,
  AnalyticsTimeframe,
  ArenaAnalyticsSlot,
  ArenaControlModeStats,
  ArenaDailyTrendPoint,
  ArenaFormatBreakdownRow,
  CommunitySurveyAnalyticsSummary,
  GlobalAnalyticsSnapshot,
  GlobalPlatformComparisonRow,
  PlatformAnalyticsSnapshot,
  PlatformSurveyBreakdownRow,
  SurveyChannelStats,
  SurveyFunnelStats,
  TileBlitzTelemetrySummary,
  UserAnalyticsDailyPoint,
  UserAnalyticsSnapshot,
} from './types.ts';

const P_PER_GBP = 100;

export function parseAnalyticsTimeframe(raw: unknown): {
  timeframe: AnalyticsTimeframe;
  days: number | null;
  sinceIso: string | null;
} {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '30d';
  let timeframe: AnalyticsTimeframe = '30d';
  let days: number | null = 30;

  if (val === '7' || val === '7d') {
    timeframe = '7d';
    days = 7;
  } else if (val === '30' || val === '30d') {
    timeframe = '30d';
    days = 30;
  } else if (val === '90' || val === '90d') {
    timeframe = '90d';
    days = 90;
  } else if (val === 'all') {
    timeframe = 'all';
    days = null;
  }

  if (!days) {
    return { timeframe, days: null, sinceIso: null };
  }

  const now = new Date();
  const startUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1), 0, 0, 0, 0));
  return {
    timeframe,
    days,
    sinceIso: startUtc.toISOString(),
  };
}

function pct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function buildChannelStats(params: {
  completed: number;
  screenedOut: number;
  failedQuality: number;
  userEarnedP: number;
  platformEarnedP?: number;
  xpEarned: number;
}): SurveyChannelStats {
  const attempts = params.completed + params.screenedOut + params.failedQuality;
  return {
    attempts,
    completed: params.completed,
    screenedOut: params.screenedOut,
    failedQuality: params.failedQuality,
    completionRatePct: pct(params.completed, attempts),
    screenOutRatePct: pct(params.screenedOut, attempts),
    userEarnedP: params.userEarnedP,
    ...(params.platformEarnedP !== undefined ? { platformEarnedP: params.platformEarnedP } : {}),
    xpEarned: params.xpEarned,
  };
}

function buildFunnel(channels: {
  simulatedCatalog: SurveyChannelStats;
  internal: SurveyChannelStats;
  thirdPartyCpx: SurveyChannelStats;
}): SurveyFunnelStats {
  const totalAttempts =
    channels.simulatedCatalog.attempts + channels.internal.attempts + channels.thirdPartyCpx.attempts;
  const completed =
    channels.simulatedCatalog.completed + channels.internal.completed + channels.thirdPartyCpx.completed;
  const screenedOut =
    channels.simulatedCatalog.screenedOut + channels.internal.screenedOut + channels.thirdPartyCpx.screenedOut;
  const failedQuality =
    channels.simulatedCatalog.failedQuality + channels.internal.failedQuality + channels.thirdPartyCpx.failedQuality;

  return {
    totalAttempts,
    completed,
    screenedOut,
    failedQuality,
    completionRatePct: pct(completed, totalAttempts),
    screenOutRatePct: pct(screenedOut, totalAttempts),
    bySource: channels,
  };
}

function computeCheckinStreaks(checkinDates: string[]): {
  activeDays: number;
  currentStreakDays: number;
  longestStreakDays: number;
} {
  const uniqueDates = Array.from(new Set(checkinDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort();
  if (uniqueDates.length === 0) {
    return { activeDays: 0, currentStreakDays: 0, longestStreakDays: 0 };
  }

  const dayIndex = (isoDate: string) => Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / 86_400_000);
  const indices = uniqueDates.map(dayIndex);

  let longest = 1;
  let running = 1;
  for (let i = 1; i < indices.length; i += 1) {
    if (indices[i] - indices[i - 1] === 1) {
      running += 1;
      if (running > longest) longest = running;
    } else {
      running = 1;
    }
  }

  const todayIdx = dayIndex(new Date().toISOString().slice(0, 10));
  const dateSet = new Set(indices);
  let cursor = dateSet.has(todayIdx) ? todayIdx : dateSet.has(todayIdx - 1) ? todayIdx - 1 : -1;
  let current = 0;
  while (cursor >= 0 && dateSet.has(cursor)) {
    current += 1;
    cursor -= 1;
  }

  return {
    activeDays: uniqueDates.length,
    currentStreakDays: current,
    longestStreakDays: longest,
  };
}

function buildDateWindow(days: number | null, existingDates: string[]): string[] {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const effectiveDays = days ?? (() => {
    const valid = existingDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    if (valid.length === 0) return 14;
    const earliest = Date.parse(`${valid[0]}T00:00:00Z`);
    const span = Math.floor((todayUtc - earliest) / 86_400_000) + 1;
    return Math.max(7, Math.min(90, span));
  })();

  const dates: string[] = [];
  for (let i = effectiveDays - 1; i >= 0; i -= 1) {
    const d = new Date(todayUtc - i * 86_400_000);
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

function formatModeLabel(format: string): string {
  switch (format) {
    case 'solo_pve_ladder':
      return 'Solo Challenge';
    case 'duel_1v1_live':
      return '1v1 Live Duel';
    case 'duel_1v1_async':
      return '1v1 Async Duel';
    case 'live_elimination':
      return 'Elimination Bracket';
    case 'lobby_fixed':
      return 'Lobby (Fixed)';
    case 'lobby_flexible':
      return 'Lobby (Flexible)';
    case 'async_leaderboard':
    default:
      return 'Leaderboard';
  }
}

function safeParseObj(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function safeParseArr(raw: unknown): unknown[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function percentile(sortedNums: number[], p: number): number {
  if (sortedNums.length === 0) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.floor((p / 100) * (sortedNums.length - 1))));
  return Math.round(sortedNums[idx]);
}

async function queryArenaSlot(scope: {
  platformId?: string;
  userId?: string;
  sinceIso: string | null;
  days?: number | null;
}): Promise<ArenaAnalyticsSlot> {
  const eClauses: string[] = [];
  const eArgs: (string | number)[] = [];
  if (scope.platformId) {
    eClauses.push(`e.platform_id = ?`);
    eArgs.push(scope.platformId);
  }
  if (scope.userId) {
    eClauses.push(`e.user_id = ?`);
    eArgs.push(scope.userId);
  }
  if (scope.sinceIso) {
    eClauses.push(`e.created_at >= ?`);
    eArgs.push(scope.sinceIso);
  }
  const eWhere = eClauses.length > 0 ? `WHERE ${eClauses.join(' AND ')}` : '';

  const entryRows = (await db
    .prepare(
      `SELECT
        e.id, e.platform_id, e.user_id, e.tournament_id, e.status,
        e.entry_fee_p, e.prize_awarded_p, e.xp_awarded,
        e.server_score, e.tie_breaker_primary, e.tie_breaker_secondary,
        e.final_rank, e.created_at,
        t.status AS tournament_status, t.snapshot_config_json,
        m.format AS mode_format,
        r.score_mismatch, r.anti_cheat_flags_json, r.review_status, r.replay_summary_json
       FROM arena_entries e
       JOIN arena_tournaments t ON t.id = e.tournament_id
       JOIN arena_modes m ON m.id = t.mode_id
       LEFT JOIN arena_replays r ON r.entry_id = e.id
       ${eWhere}
       ORDER BY e.created_at ASC`
    )
    .all(...eArgs)) as Array<Record<string, unknown>>;

  // Tournament-level economics (admin/global/platform only)
  let rakeCollectedP = 0;
  let subsidyUsedP = 0;
  let avgFillRatePct = 0;
  const dailyTournamentMap = new Map<string, { rakeP: number; subsidyP: number }>();

  if (!scope.userId) {
    const tClauses: string[] = [];
    const tArgs: (string | number)[] = [];
    if (scope.platformId) {
      tClauses.push(`platform_id = ?`);
      tArgs.push(scope.platformId);
    }
    if (scope.sinceIso) {
      tClauses.push(`created_at >= ?`);
      tArgs.push(scope.sinceIso);
    }
    const tWhere = tClauses.length > 0 ? `WHERE ${tClauses.join(' AND ')}` : '';
    const tRows = (await db
      .prepare(
        `SELECT status, entrants_count, max_entrants, platform_fee_swept_p, arena_subsidy_used_p, created_at, settled_at
         FROM arena_tournaments
         ${tWhere}`
      )
      .all(...tArgs)) as Array<Record<string, unknown>>;

    let fillRatioSum = 0;
    let fillCount = 0;
    for (const tr of tRows) {
      const rake = Number(tr.platform_fee_swept_p ?? 0);
      const sub = Number(tr.arena_subsidy_used_p ?? 0);
      rakeCollectedP += rake;
      subsidyUsedP += sub;
      const maxE = Number(tr.max_entrants ?? 0);
      const cnt = Number(tr.entrants_count ?? 0);
      if (maxE > 0 && String(tr.status) !== 'cancelled_refunded') {
        fillRatioSum += Math.min(1, cnt / maxE);
        fillCount += 1;
      }
      const dayKey = String(tr.settled_at || tr.created_at || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        const cur = dailyTournamentMap.get(dayKey) ?? { rakeP: 0, subsidyP: 0 };
        cur.rakeP += rake;
        cur.subsidyP += sub;
        dailyTournamentMap.set(dayKey, cur);
      }
    }
    avgFillRatePct = fillCount > 0 ? Math.round((fillRatioSum / fillCount) * 1000) / 10 : 0;
  }

  let entriesRefunded = 0;
  let activeCount = 0;
  let settledMatches = 0;
  let wins = 0;
  let losses = 0;
  let totalWageredP = 0;
  let totalPayoutP = 0;
  let totalXpWon = 0;
  let heldReplaysCount = 0;
  let flaggedReplayCount = 0;
  let scoreMismatchCount = 0;
  let replayTotalCount = 0;
  const uniquePlayerSet = new Set<string>();
  const ranks: number[] = [];
  const allScores: number[] = [];

  const formatMap = new Map<
    string,
    {
      entries: number;
      settled: number;
      wins: number;
      totalEntryFeesP: number;
      totalPrizesP: number;
      totalXpWon: number;
      scores: number[];
    }
  >();

  const dailyMap = new Map<
    string,
    { entries: number; settled: number; spentP: number; wonP: number; xpWon: number }
  >();

  // Tile-Clearing Blitz accumulators
  let tbRuns = 0;
  const tbScores: number[] = [];
  let tbMultSum = 0;
  let tbBestMult = 0;
  let tbMaxChain = 0;
  let tbValidMoves = 0;
  let tbTotalMoves = 0;
  let tbClearedTiles = 0;
  let tbReshuffles = 0;
  let tbElapsedMsSum = 0;
  let tbCompleted = 0;
  let tbEarlyExits = 0;
  let tbExpired = 0;

  const ctrlMap = new Map<
    string,
    {
      runs: number;
      scores: number[];
      multSum: number;
      validMoves: number;
      totalMoves: number;
    }
  >();

  for (const row of entryRows) {
    const status = String(row.status);
    const dayKey = String(row.created_at ?? '').slice(0, 10);
    const snap = safeParseObj(row.snapshot_config_json);
    const snapMode = (snap.mode && typeof snap.mode === 'object' ? snap.mode : {}) as Record<string, unknown>;
    const snapGame = (snap.game && typeof snap.game === 'object' ? snap.game : {}) as Record<string, unknown>;
    const format = String(snapMode.format || row.mode_format || 'async_leaderboard');

    if (status === 'refunded') {
      entriesRefunded += 1;
      continue;
    }

    activeCount += 1;
    uniquePlayerSet.add(`${String(row.platform_id)}:${String(row.user_id)}`);

    const feeP = Number(row.entry_fee_p ?? 0);
    const prizeP = Number(row.prize_awarded_p ?? 0);
    const xp = Number(row.xp_awarded ?? 0);
    const isSettled = status === 'settled';
    const isWin = prizeP > 0 || xp > 0;
    const score =
      row.server_score !== null && row.server_score !== undefined ? Number(row.server_score) : null;
    const rank =
      row.final_rank !== null && row.final_rank !== undefined ? Number(row.final_rank) : null;

    totalWageredP += feeP;
    totalPayoutP += prizeP;
    totalXpWon += xp;
    if (isSettled) {
      settledMatches += 1;
      if (isWin) wins += 1;
      else losses += 1;
    }
    if (rank !== null && rank >= 1) ranks.push(rank);
    if (score !== null) allScores.push(score);

    // Format bucket
    const fBucket = formatMap.get(format) ?? {
      entries: 0,
      settled: 0,
      wins: 0,
      totalEntryFeesP: 0,
      totalPrizesP: 0,
      totalXpWon: 0,
      scores: [],
    };
    fBucket.entries += 1;
    if (isSettled) {
      fBucket.settled += 1;
      if (isWin) fBucket.wins += 1;
    }
    fBucket.totalEntryFeesP += feeP;
    fBucket.totalPrizesP += prizeP;
    fBucket.totalXpWon += xp;
    if (score !== null) fBucket.scores.push(score);
    formatMap.set(format, fBucket);

    // Daily bucket
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      const dBucket = dailyMap.get(dayKey) ?? { entries: 0, settled: 0, spentP: 0, wonP: 0, xpWon: 0 };
      dBucket.entries += 1;
      if (isSettled) dBucket.settled += 1;
      dBucket.spentP += feeP;
      dBucket.wonP += prizeP;
      dBucket.xpWon += xp;
      dailyMap.set(dayKey, dBucket);
    }

    // Replay telemetry
    if (row.replay_summary_json !== null && row.replay_summary_json !== undefined) {
      replayTotalCount += 1;
      const revStatus = String(row.review_status ?? 'clean');
      const flags = safeParseArr(row.anti_cheat_flags_json);
      if (revStatus === 'held_for_staff') heldReplaysCount += 1;
      if (flags.length > 0 || revStatus === 'held_for_staff' || revStatus === 'staff_voided') {
        flaggedReplayCount += 1;
      }
      if (Boolean(row.score_mismatch)) scoreMismatchCount += 1;

      const summary = safeParseObj(row.replay_summary_json);
      const runScore = score ?? Number(summary.serverReplayedScore ?? 0);
      const peakMult = Number(summary.peakMultiplier ?? row.tie_breaker_primary ?? 1);
      const elapsedMs = Number(summary.lastScoreChangeElapsedMs ?? row.tie_breaker_secondary ?? 0);
      const maxChain = Number(summary.maxChain ?? 0);
      const totalMoves = Number(summary.totalMoves ?? 0);
      const validMoves = Number(summary.validMoves ?? 0);
      const cleared = Number(summary.totalClearedTiles ?? 0);
      const reshuffles = Number(summary.reshufflesCount ?? 0);
      const reason = String(summary.finishReason ?? 'completed');

      tbRuns += 1;
      tbScores.push(runScore);
      tbMultSum += peakMult;
      if (peakMult > tbBestMult) tbBestMult = peakMult;
      if (maxChain > tbMaxChain) tbMaxChain = maxChain;
      tbValidMoves += validMoves;
      tbTotalMoves += totalMoves;
      tbClearedTiles += cleared;
      tbReshuffles += reshuffles;
      tbElapsedMsSum += Math.max(0, elapsedMs);
      if (reason === 'leave_early') tbEarlyExits += 1;
      else if (reason.includes('expired')) tbExpired += 1;
      else tbCompleted += 1;

      const defaultRules =
        snapGame.defaultRules && typeof snapGame.defaultRules === 'object'
          ? (snapGame.defaultRules as Record<string, unknown>)
          : {};
      const overrides =
        snapMode.ruleOverrides && typeof snapMode.ruleOverrides === 'object'
          ? (snapMode.ruleOverrides as Record<string, unknown>)
          : {};
      const controlMode = String(overrides.controlMode ?? defaultRules.controlMode ?? 'swipe');
      const cBucket = ctrlMap.get(controlMode) ?? {
        runs: 0,
        scores: [],
        multSum: 0,
        validMoves: 0,
        totalMoves: 0,
      };
      cBucket.runs += 1;
      cBucket.scores.push(runScore);
      cBucket.multSum += peakMult;
      cBucket.validMoves += validMoves;
      cBucket.totalMoves += totalMoves;
      ctrlMap.set(controlMode, cBucket);
    }
  }

  tbScores.sort((a, b) => a - b);
  const tbAvgScore = tbRuns > 0 ? Math.round(tbScores.reduce((s, v) => s + v, 0) / tbRuns) : 0;
  const byControlMode: ArenaControlModeStats[] = Array.from(ctrlMap.entries()).map(([mode, c]) => ({
    mode,
    runs: c.runs,
    avgScore: c.runs > 0 ? Math.round(c.scores.reduce((s, v) => s + v, 0) / c.runs) : 0,
    bestScore: c.scores.length > 0 ? Math.max(...c.scores) : 0,
    avgMultiplier: c.runs > 0 ? Math.round((c.multSum / c.runs) * 100) / 100 : 1,
    moveAccuracyPct: pct(c.validMoves, c.totalMoves),
  }));

  const tileBlitz: TileBlitzTelemetrySummary = {
    runsAnalyzed: tbRuns,
    bestScore: tbScores.length > 0 ? tbScores[tbScores.length - 1] : 0,
    avgScore: tbAvgScore,
    medianScore: percentile(tbScores, 50),
    p90Score: percentile(tbScores, 90),
    bestMultiplier: Math.round(tbBestMult * 100) / 100,
    avgMultiplier: tbRuns > 0 ? Math.round((tbMultSum / tbRuns) * 100) / 100 : 0,
    maxChain: tbMaxChain,
    moveAccuracyPct: pct(tbValidMoves, tbTotalMoves),
    totalClearedTiles: tbClearedTiles,
    avgClearedTiles: tbRuns > 0 ? Math.round(tbClearedTiles / tbRuns) : 0,
    avgReshuffles: tbRuns > 0 ? Math.round((tbReshuffles / tbRuns) * 10) / 10 : 0,
    avgElapsedSec: tbRuns > 0 ? Math.round((tbElapsedMsSum / tbRuns / 1000) * 10) / 10 : 0,
    completedRuns: tbCompleted,
    earlyExits: tbEarlyExits,
    expiredRuns: tbExpired,
    byControlMode,
  };

  const byFormat: ArenaFormatBreakdownRow[] = Array.from(formatMap.entries())
    .map(([format, f]) => ({
      format,
      label: formatModeLabel(format),
      entries: f.entries,
      settled: f.settled,
      wins: f.wins,
      winRatePct: pct(f.wins, f.settled),
      totalEntryFeesP: f.totalEntryFeesP,
      totalPrizesP: f.totalPrizesP,
      totalXpWon: f.totalXpWon,
      avgScore: f.scores.length > 0 ? Math.round(f.scores.reduce((s, v) => s + v, 0) / f.scores.length) : null,
    }))
    .sort((a, b) => b.entries - a.entries);

  const allArenaDates = Array.from(new Set([...dailyMap.keys(), ...dailyTournamentMap.keys()]));
  const windowDates = buildDateWindow(scope.days ?? null, allArenaDates);
  const dailySeries: ArenaDailyTrendPoint[] = windowDates.map((date) => {
    const d = dailyMap.get(date);
    const t = dailyTournamentMap.get(date);
    return {
      date,
      entries: d?.entries ?? 0,
      settled: d?.settled ?? 0,
      spentP: d?.spentP ?? 0,
      wonP: d?.wonP ?? 0,
      xpWon: d?.xpWon ?? 0,
      rakeP: t?.rakeP ?? 0,
      subsidyP: t?.subsidyP ?? 0,
    };
  });

  return {
    status: activeCount > 0 ? 'active' : 'ready_pending_launch',
    matchesPlayed: activeCount,
    wins,
    losses,
    draws: 0,
    totalWageredP,
    totalPayoutP,
    netP: totalPayoutP - totalWageredP,
    entriesRefunded,
    settledMatches,
    uniquePlayers: uniquePlayerSet.size,
    winRatePct: pct(wins, settledMatches),
    totalXpWon,
    rakeCollectedP,
    subsidyUsedP,
    netMarginP: rakeCollectedP - subsidyUsedP,
    avgFillRatePct,
    refundRatePct: pct(entriesRefunded, activeCount + entriesRefunded),
    heldReplaysCount,
    flaggedReplayCount,
    flaggedReplayRatePct: pct(flaggedReplayCount, replayTotalCount),
    scoreMismatchCount,
    avgRank: ranks.length > 0 ? Math.round((ranks.reduce((s, r) => s + r, 0) / ranks.length) * 10) / 10 : null,
    bestRank: ranks.length > 0 ? Math.min(...ranks) : null,
    avgScore: allScores.length > 0 ? Math.round(allScores.reduce((s, v) => s + v, 0) / allScores.length) : null,
    bestScore: allScores.length > 0 ? Math.max(...allScores) : null,
    byFormat,
    tileBlitz,
    dailySeries,
  };
}

async function querySurveyFunnelAndDaily(params: {
  platformId?: string;
  userId?: string;
  sinceIso: string | null;
}): Promise<{
  funnel: SurveyFunnelStats;
  dailyInternal: Map<string, { completed: number; screenedOut: number; failedQuality: number; earnedP: number; xp: number }>;
  dailySimAndCpx: Map<string, { completed: number; screenedOut: number; earnedP: number; xp: number }>;
}> {
  const { platformId, userId, sinceIso } = params;

  // 1. Simulated Catalog Surveys (from ledger_transactions)
  const simWhere: string[] = [`tx_type = 'survey_credit'`, `reference_type = 'internal_survey'`];
  const simArgs: (string | number)[] = [];
  if (platformId) {
    simWhere.push(`platform_id = ?`);
    simArgs.push(platformId);
  }
  if (userId) {
    simWhere.push(`user_id = ?`);
    simArgs.push(userId);
  }
  if (sinceIso) {
    simWhere.push(`created_at >= ?`);
    simArgs.push(sinceIso);
  }

  const simAgg = (await db
    .prepare(
      `SELECT COUNT(*) AS completed, COALESCE(SUM(amount), 0) AS user_earned, COALESCE(SUM(xp_delta), 0) AS xp_earned
       FROM ledger_transactions
       WHERE ${simWhere.join(' AND ')}`
    )
    .get(...simArgs)) as { completed: number; user_earned: number; xp_earned: number };

  // Simulated platform earnings (only when platform/global)
  let simPlatformEarnedP = 0;
  if (!userId) {
    const finSimWhere: string[] = [`entry_type = 'third_party_revenue'`, `category = 'catalog_survey'`];
    const finSimArgs: (string | number)[] = [];
    if (platformId) {
      finSimWhere.push(`platform_id = ?`);
      finSimArgs.push(platformId);
    }
    if (sinceIso) {
      finSimWhere.push(`created_at >= ?`);
      finSimArgs.push(sinceIso);
    }
    const finSim = (await db
      .prepare(
        `SELECT COALESCE(SUM(platform_earned_p), 0) AS platform_earned
         FROM platform_financial_ledger
         WHERE ${finSimWhere.join(' AND ')}`
      )
      .get(...finSimArgs)) as { platform_earned: number };
    simPlatformEarnedP = Number(finSim?.platform_earned ?? 0);
  }

  // 2. Native Internal Surveys (from internal_survey_completions)
  const intWhere: string[] = [];
  const intArgs: (string | number)[] = [];
  if (platformId) {
    intWhere.push(`platform_id = ?`);
    intArgs.push(platformId);
  }
  if (userId) {
    intWhere.push(`user_id = ?`);
    intArgs.push(userId);
  }
  if (sinceIso) {
    intWhere.push(`created_at >= ?`);
    intArgs.push(sinceIso);
  }
  const intWhereSql = intWhere.length > 0 ? `WHERE ${intWhere.join(' AND ')}` : '';

  const intAgg = (await db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN outcome = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
        COALESCE(SUM(CASE WHEN outcome = 'screened_out' THEN 1 ELSE 0 END), 0) AS screened_out,
        COALESCE(SUM(CASE WHEN outcome = 'failed_quality' THEN 1 ELSE 0 END), 0) AS failed_quality,
        COALESCE(SUM(reward_credited), 0) AS user_earned,
        COALESCE(SUM(xp_credited), 0) AS xp_earned
       FROM internal_survey_completions
       ${intWhereSql}`
    )
    .get(...intArgs)) as {
      completed: number;
      screened_out: number;
      failed_quality: number;
      user_earned: number;
      xp_earned: number;
    };

  // 3. 3rd-Party CPX Callbacks (completions, screenouts, reversals)
  const cpxWhere: string[] = [
    `reference_type IN ('cpx_postback', 'cpx_screenout', 'cpx_reversal')`,
    `tx_type IN ('survey_credit', 'survey_reversal')`,
  ];
  const cpxArgs: (string | number)[] = [];
  if (platformId) {
    cpxWhere.push(`platform_id = ?`);
    cpxArgs.push(platformId);
  }
  if (userId) {
    cpxWhere.push(`user_id = ?`);
    cpxArgs.push(userId);
  }
  if (sinceIso) {
    cpxWhere.push(`created_at >= ?`);
    cpxArgs.push(sinceIso);
  }
  const cpxAgg = (await db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN tx_type = 'survey_credit' AND reference_type = 'cpx_postback' THEN 1 ELSE 0 END), 0) AS completed,
        COALESCE(SUM(amount), 0) AS user_earned,
        COALESCE(SUM(xp_delta), 0) AS xp_earned
       FROM ledger_transactions
       WHERE ${cpxWhere.join(' AND ')}`
    )
    .get(...cpxArgs)) as { completed: number; user_earned: number; xp_earned: number };

  const pbWhere: string[] = [
    `provider = 'cpx'`,
    `processing_status IN ('screenout_credited', 'screenout_platform_credited', 'screenout_logged')`,
  ];
  const pbArgs: (string | number)[] = [];
  if (platformId) {
    pbWhere.push(`platform_id = ?`);
    pbArgs.push(platformId);
  }
  if (userId) {
    pbWhere.push(`user_id = ?`);
    pbArgs.push(userId);
  }
  if (sinceIso) {
    pbWhere.push(`created_at >= ?`);
    pbArgs.push(sinceIso);
  }
  const pbScreenout = (await db
    .prepare(`SELECT COUNT(*) AS count FROM postback_events WHERE ${pbWhere.join(' AND ')}`)
    .get(...pbArgs)) as { count: number };

  let cpxPlatformEarnedP = 0;
  if (!userId) {
    const finCpxWhere: string[] = [
      `entry_type IN ('third_party_revenue', 'third_party_screenout', 'third_party_reversal')`,
      `category = 'cpx_survey'`,
    ];
    const finCpxArgs: (string | number)[] = [];
    if (platformId) {
      finCpxWhere.push(`platform_id = ?`);
      finCpxArgs.push(platformId);
    }
    if (sinceIso) {
      finCpxWhere.push(`created_at >= ?`);
      finCpxArgs.push(sinceIso);
    }
    const finCpx = (await db
      .prepare(
        `SELECT COALESCE(SUM(platform_earned_p), 0) AS platform_earned
         FROM platform_financial_ledger
         WHERE ${finCpxWhere.join(' AND ')}`
      )
      .get(...finCpxArgs)) as { platform_earned: number };
    cpxPlatformEarnedP = Number(finCpx?.platform_earned ?? 0);
  }

  const simulatedCatalog = buildChannelStats({
    completed: Number(simAgg?.completed ?? 0),
    screenedOut: 0,
    failedQuality: 0,
    userEarnedP: Number(simAgg?.user_earned ?? 0),
    ...(!userId ? { platformEarnedP: simPlatformEarnedP } : {}),
    xpEarned: Number(simAgg?.xp_earned ?? 0),
  });

  const internal = buildChannelStats({
    completed: Number(intAgg?.completed ?? 0),
    screenedOut: Number(intAgg?.screened_out ?? 0),
    failedQuality: Number(intAgg?.failed_quality ?? 0),
    userEarnedP: Number(intAgg?.user_earned ?? 0),
    ...(!userId ? { platformEarnedP: 0 } : {}),
    xpEarned: Number(intAgg?.xp_earned ?? 0),
  });

  const thirdPartyCpx = buildChannelStats({
    completed: Number(cpxAgg?.completed ?? 0),
    screenedOut: Number(pbScreenout?.count ?? 0),
    failedQuality: 0,
    userEarnedP: Number(cpxAgg?.user_earned ?? 0),
    ...(!userId ? { platformEarnedP: cpxPlatformEarnedP } : {}),
    xpEarned: Number(cpxAgg?.xp_earned ?? 0),
  });

  // Daily series rows for internal surveys
  const dailyInternal = new Map<
    string,
    { completed: number; screenedOut: number; failedQuality: number; earnedP: number; xp: number }
  >();
  const intDailyRows = (await db
    .prepare(
      `SELECT
        substr(created_at, 1, 10) AS day,
        COALESCE(SUM(CASE WHEN outcome = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
        COALESCE(SUM(CASE WHEN outcome = 'screened_out' THEN 1 ELSE 0 END), 0) AS screened_out,
        COALESCE(SUM(CASE WHEN outcome = 'failed_quality' THEN 1 ELSE 0 END), 0) AS failed_quality,
        COALESCE(SUM(reward_credited), 0) AS earned_p,
        COALESCE(SUM(xp_credited), 0) AS xp
       FROM internal_survey_completions
       ${intWhereSql}
       GROUP BY day`
    )
    .all(...intArgs)) as Array<{
      day: string;
      completed: number;
      screened_out: number;
      failed_quality: number;
      earned_p: number;
      xp: number;
    }>;
  for (const r of intDailyRows) {
    dailyInternal.set(r.day, {
      completed: Number(r.completed ?? 0),
      screenedOut: Number(r.screened_out ?? 0),
      failedQuality: Number(r.failed_quality ?? 0),
      earnedP: Number(r.earned_p ?? 0),
      xp: Number(r.xp ?? 0),
    });
  }

  // Daily series rows for simulated catalog + CPX postback surveys (completions, screenouts, reversals)
  const ledgerSimCpxWhere: string[] = [
    `tx_type IN ('survey_credit', 'survey_reversal')`,
    `reference_type IN ('internal_survey', 'cpx_postback', 'cpx_screenout', 'cpx_reversal')`,
  ];
  const ledgerSimCpxArgs: (string | number)[] = [];
  if (platformId) {
    ledgerSimCpxWhere.push(`platform_id = ?`);
    ledgerSimCpxArgs.push(platformId);
  }
  if (userId) {
    ledgerSimCpxWhere.push(`user_id = ?`);
    ledgerSimCpxArgs.push(userId);
  }
  if (sinceIso) {
    ledgerSimCpxWhere.push(`created_at >= ?`);
    ledgerSimCpxArgs.push(sinceIso);
  }

  const dailySimAndCpx = new Map<
    string,
    { completed: number; screenedOut: number; earnedP: number; xp: number }
  >();
  const simCpxDailyRows = (await db
    .prepare(
      `SELECT
        substr(created_at, 1, 10) AS day,
        COALESCE(SUM(CASE WHEN tx_type = 'survey_credit' AND reference_type IN ('internal_survey', 'cpx_postback') THEN 1 ELSE 0 END), 0) AS completed,
        COALESCE(SUM(CASE WHEN tx_type = 'survey_credit' AND reference_type = 'cpx_screenout' THEN 1 ELSE 0 END), 0) AS screened_out,
        COALESCE(SUM(amount), 0) AS earned_p,
        COALESCE(SUM(xp_delta), 0) AS xp
       FROM ledger_transactions
       WHERE ${ledgerSimCpxWhere.join(' AND ')}
       GROUP BY day`
    )
    .all(...ledgerSimCpxArgs)) as Array<{
      day: string;
      completed: number;
      screened_out: number;
      earned_p: number;
      xp: number;
    }>;

  for (const r of simCpxDailyRows) {
    dailySimAndCpx.set(r.day, {
      completed: Number(r.completed ?? 0),
      screenedOut: Number(r.screened_out ?? 0),
      earnedP: Number(r.earned_p ?? 0),
      xp: Number(r.xp ?? 0),
    });
  }

  return {
    funnel: buildFunnel({ simulatedCatalog, internal, thirdPartyCpx }),
    dailyInternal,
    dailySimAndCpx,
  };
}

export async function getUserAnalyticsSnapshot(
  platformId: string,
  userId: string,
  rawTimeframe?: unknown
): Promise<UserAnalyticsSnapshot | null> {
  const user = (await db
    .prepare(
      `SELECT id, balance, xp, level, profile_completeness_pct, created_at
       FROM platform_users
       WHERE platform_id = ? AND id = ?`
    )
    .get(platformId, userId)) as
    | {
        id: string;
        balance: number;
        xp: number;
        level: number;
        profile_completeness_pct: number;
        created_at: string;
      }
    | undefined;

  if (!user) return null;

  const platformRow = (await db
    .prepare(`SELECT currency_symbol FROM platforms WHERE id = ?`)
    .get(platformId)) as { currency_symbol: string } | undefined;

  const { timeframe, days, sinceIso } = parseAnalyticsTimeframe(rawTimeframe);
  const { funnel, dailyInternal, dailySimAndCpx } = await querySurveyFunnelAndDaily({
    platformId,
    userId,
    sinceIso,
  });

  // Lifetime positive earnings (excluding payout_refund)
  const lifetimeRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(
        CASE
          WHEN tx_type IN ('survey_credit', 'perk_credit', 'level_reward', 'referral_bonus') AND amount > 0 THEN amount
          WHEN tx_type = 'admin_adjust' AND amount > 0 THEN amount
          ELSE 0
        END
      ), 0) AS total
      FROM ledger_transactions
      WHERE platform_id = ? AND user_id = ?`
    )
    .get(platformId, userId)) as { total: number };

  const currentBalanceP = Number(user.balance ?? 0);
  const lifetimeEarnedP = Math.max(Number(lifetimeRow?.total ?? 0), currentBalanceP);

  // Period earnings by source
  const periodWhere = sinceIso
    ? `platform_id = ? AND user_id = ? AND created_at >= ?`
    : `platform_id = ? AND user_id = ?`;
  const periodArgs = sinceIso ? [platformId, userId, sinceIso] : [platformId, userId];

  const periodBreakdown = (await db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN tx_type = 'survey_credit' AND reference_type = 'internal_survey' AND amount > 0 THEN amount ELSE 0 END), 0) AS simulated_surveys_p,
        COALESCE(SUM(CASE WHEN tx_type = 'survey_credit' AND reference_type IN ('internal_survey_tool', 'internal_survey_screenout') AND amount > 0 THEN amount ELSE 0 END), 0) AS internal_surveys_p,
        COALESCE(SUM(CASE WHEN tx_type IN ('survey_credit', 'survey_reversal') AND reference_type IN ('cpx_postback', 'cpx_screenout', 'cpx_reversal') THEN amount ELSE 0 END), 0) AS cpx_p,
        COALESCE(SUM(CASE WHEN tx_type = 'perk_credit' AND amount > 0 THEN amount ELSE 0 END), 0) AS perks_p,
        COALESCE(SUM(CASE WHEN tx_type = 'level_reward' AND amount > 0 THEN amount ELSE 0 END), 0) AS level_rewards_p,
        COALESCE(SUM(CASE WHEN tx_type = 'referral_bonus' AND amount > 0 THEN amount ELSE 0 END), 0) AS referrals_p,
        COALESCE(SUM(CASE WHEN tx_type = 'admin_adjust' AND amount > 0 THEN amount ELSE 0 END), 0) AS adjustments_p,
        COALESCE(SUM(CASE WHEN xp_delta > 0 THEN xp_delta ELSE 0 END), 0) AS period_xp
       FROM ledger_transactions
       WHERE ${periodWhere}`
    )
    .get(...periodArgs)) as {
      simulated_surveys_p: number;
      internal_surveys_p: number;
      cpx_p: number;
      perks_p: number;
      level_rewards_p: number;
      referrals_p: number;
      adjustments_p: number;
      period_xp: number;
    };

  const earningsBySource = {
    simulatedSurveysP: Number(periodBreakdown?.simulated_surveys_p ?? 0),
    internalSurveysP: Number(periodBreakdown?.internal_surveys_p ?? 0),
    thirdPartyCpxP: Number(periodBreakdown?.cpx_p ?? 0),
    perksP: Number(periodBreakdown?.perks_p ?? 0),
    levelRewardsP: Number(periodBreakdown?.level_rewards_p ?? 0),
    referralsP: Number(periodBreakdown?.referrals_p ?? 0),
    adjustmentsP: Number(periodBreakdown?.adjustments_p ?? 0),
  };

  const periodEarnedP =
    earningsBySource.simulatedSurveysP +
    earningsBySource.internalSurveysP +
    earningsBySource.thirdPartyCpxP +
    earningsBySource.perksP +
    earningsBySource.levelRewardsP +
    earningsBySource.referralsP +
    earningsBySource.adjustmentsP;

  // Payout summary
  const payoutRow = (await db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END), 0) AS paid_total,
        COALESCE(SUM(CASE WHEN status IN ('pending', 'approved') THEN amount ELSE 0 END), 0) AS pending_total
       FROM payout_requests
       WHERE platform_id = ? AND user_id = ?`
    )
    .get(platformId, userId)) as { paid_total: number; pending_total: number };

  // Streaks & engagement
  const checkinRows = (await db
    .prepare(`SELECT checkin_date FROM user_checkins WHERE platform_id = ? AND user_id = ? ORDER BY checkin_date ASC`)
    .all(platformId, userId)) as Array<{ checkin_date: string }>;
  const streaks = computeCheckinStreaks(checkinRows.map((r) => r.checkin_date));

  const periodCheckinsCount = sinceIso
    ? (
        (await db
          .prepare(
            `SELECT COUNT(DISTINCT checkin_date) AS count FROM user_checkins WHERE platform_id = ? AND user_id = ? AND checkin_date >= ?`
          )
          .get(platformId, userId, sinceIso.slice(0, 10))) as { count: number }
      ).count
    : streaks.activeDays;

  const perksClaimedRow = (await db
    .prepare(
      sinceIso
        ? `SELECT COUNT(*) AS count FROM user_perk_progress WHERE platform_id = ? AND user_id = ? AND claimed_at IS NOT NULL AND claimed_at >= ?`
        : `SELECT COUNT(*) AS count FROM user_perk_progress WHERE platform_id = ? AND user_id = ? AND claimed_at IS NOT NULL`
    )
    .get(...(sinceIso ? [platformId, userId, sinceIso] : [platformId, userId]))) as { count: number };

  const referralsRow = (await db
    .prepare(`SELECT COUNT(*) AS count FROM platform_users WHERE platform_id = ? AND referred_by = ?`)
    .get(platformId, userId)) as { count: number };

  // Daily ledger earnings (all positive earnings per day)
  const ledgerDailyRows = (await db
    .prepare(
      `SELECT
        substr(created_at, 1, 10) AS day,
        COALESCE(SUM(
          CASE
            WHEN tx_type IN ('survey_credit', 'perk_credit', 'level_reward', 'referral_bonus') AND amount > 0 THEN amount
            WHEN tx_type = 'admin_adjust' AND amount > 0 THEN amount
            ELSE 0
          END
        ), 0) AS earned_p,
        COALESCE(SUM(CASE WHEN xp_delta > 0 THEN xp_delta ELSE 0 END), 0) AS xp_earned
       FROM ledger_transactions
       WHERE ${periodWhere}
       GROUP BY day`
    )
    .all(...periodArgs)) as Array<{ day: string; earned_p: number; xp_earned: number }>;

  const ledgerDailyMap = new Map<string, { earnedP: number; xpEarned: number }>();
  for (const r of ledgerDailyRows) {
    ledgerDailyMap.set(r.day, { earnedP: Number(r.earned_p ?? 0), xpEarned: Number(r.xp_earned ?? 0) });
  }

  const allDates = Array.from(
    new Set([...dailyInternal.keys(), ...dailySimAndCpx.keys(), ...ledgerDailyMap.keys()])
  );
  const windowDates = buildDateWindow(days, allDates);
  const dailySeries: UserAnalyticsDailyPoint[] = windowDates.map((date) => {
    const intPt = dailyInternal.get(date);
    const simPt = dailySimAndCpx.get(date);
    const ledPt = ledgerDailyMap.get(date);
    return {
      date,
      surveysCompleted: (intPt?.completed ?? 0) + (simPt?.completed ?? 0),
      screenedOut: intPt?.screenedOut ?? 0,
      earnedP: ledPt?.earnedP ?? 0,
      xpEarned: ledPt?.xpEarned ?? 0,
    };
  });

  const surveyEarnedTotal =
    earningsBySource.simulatedSurveysP + earningsBySource.internalSurveysP + earningsBySource.thirdPartyCpxP;
  const avgEarnedPerSurveyP = funnel.completed > 0 ? Math.round(surveyEarnedTotal / funnel.completed) : 0;

  const totalXp = Number(user.xp ?? 0);
  const levelProgress = await computeLevelStateForXp(platformId, totalXp);

  return {
    platformId,
    currencySymbol: platformRow?.currency_symbol ?? 'P',
    timeframe,
    sinceIso,
    summary: {
      lifetimeEarnedP,
      periodEarnedP,
      currentBalanceP,
      totalWithdrawnP: Number(payoutRow?.paid_total ?? 0),
      pendingPayoutP: Number(payoutRow?.pending_total ?? 0),
      totalXp,
      periodXp: Number(periodBreakdown?.period_xp ?? 0),
      level: levelProgress.level,
      avgEarnedPerSurveyP,
    },
    surveys: funnel,
    earningsBySource,
    engagement: {
      activeCheckinDays: Number(periodCheckinsCount ?? 0),
      currentStreakDays: streaks.currentStreakDays,
      longestStreakDays: streaks.longestStreakDays,
      perksClaimed: Number(perksClaimedRow?.count ?? 0),
      referralsCount: Number(referralsRow?.count ?? 0),
      profileCompletenessPct: Number(user.profile_completeness_pct ?? 0),
      memberSince: String(user.created_at),
    },
    dailySeries,
    arena: await queryArenaSlot({ platformId, userId, sinceIso, days }),
  };
}

async function queryCohortCounts(platformId?: string, sinceIso: string | null = null) {
  const now = Date.now();
  const iso1d = new Date(now - 1 * 86_400_000).toISOString().slice(0, 10);
  const iso7d = new Date(now - 7 * 86_400_000).toISOString().slice(0, 10);
  const iso30d = new Date(now - 30 * 86_400_000).toISOString().slice(0, 10);

  const userWhere = platformId ? `WHERE platform_id = ?` : '';
  const userArgs = platformId ? [platformId] : [];
  const totals = (await db
    .prepare(
      `SELECT
        COUNT(*) AS total_users,
        COALESCE(AVG(profile_completeness_pct), 0) AS avg_completeness
       FROM platform_users ${userWhere}`
    )
    .get(...userArgs)) as { total_users: number; avg_completeness: number };

  const newWhere = [
    ...(platformId ? [`platform_id = ?`] : []),
    ...(sinceIso ? [`created_at >= ?`] : []),
  ];
  const newArgs = [
    ...(platformId ? [platformId] : []),
    ...(sinceIso ? [sinceIso] : []),
  ];
  const newRow = (await db
    .prepare(`SELECT COUNT(*) AS count FROM platform_users ${newWhere.length ? `WHERE ${newWhere.join(' AND ')}` : ''}`)
    .get(...newArgs)) as { count: number };

  const checkinCount = async (sinceDay: string | null) => {
    const cWhere = [
      ...(platformId ? [`platform_id = ?`] : []),
      ...(sinceDay ? [`checkin_date >= ?`] : []),
    ];
    const cArgs = [
      ...(platformId ? [platformId] : []),
      ...(sinceDay ? [sinceDay] : []),
    ];
    const r = (await db
      .prepare(
        `SELECT COUNT(DISTINCT ${platformId ? 'user_id' : "platform_id || ':' || user_id"}) AS count
         FROM user_checkins ${cWhere.length ? `WHERE ${cWhere.join(' AND ')}` : ''}`
      )
      .get(...cArgs)) as { count: number };
    return Number(r?.count ?? 0);
  };

  return {
    totalUsers: Number(totals?.total_users ?? 0),
    newUsersInRange: Number(newRow?.count ?? 0),
    avgProfileCompletenessPct: Math.round(Number(totals?.avg_completeness ?? 0)),
    dau: await checkinCount(iso1d),
    wau: await checkinCount(iso7d),
    mau: await checkinCount(iso30d),
    activeUsersInRange: await checkinCount(sinceIso ? sinceIso.slice(0, 10) : null),
  };
}

async function buildAdminDailySeries(params: {
  platformId?: string;
  sinceIso: string | null;
  days: number | null;
  dailyInternal: Map<string, { completed: number; screenedOut: number; failedQuality: number; earnedP: number; xp: number }>;
  dailySimAndCpx: Map<string, { completed: number; screenedOut: number; earnedP: number; xp: number }>;
}): Promise<AdminAnalyticsDailyPoint[]> {
  const { platformId, sinceIso, days, dailyInternal, dailySimAndCpx } = params;

  const finWhere: string[] = [];
  const finArgs: (string | number)[] = [];
  if (platformId) {
    finWhere.push(`platform_id = ?`);
    finArgs.push(platformId);
  }
  if (sinceIso) {
    finWhere.push(`created_at >= ?`);
    finArgs.push(sinceIso);
  }
  const finWhereSql = finWhere.length ? `WHERE ${finWhere.join(' AND ')}` : '';
  const finRows = (await db
    .prepare(
      `SELECT
        substr(created_at, 1, 10) AS day,
        COALESCE(SUM(CASE WHEN user_delta_p > 0 THEN user_delta_p ELSE 0 END), 0) AS user_earned,
        COALESCE(SUM(CASE WHEN entry_type IN ('third_party_revenue', 'third_party_screenout', 'third_party_reversal') THEN platform_earned_p ELSE 0 END), 0) AS platform_earned
       FROM platform_financial_ledger
       ${finWhereSql}
       GROUP BY day`
    )
    .all(...finArgs)) as Array<{ day: string; user_earned: number; platform_earned: number }>;

  const finMap = new Map<string, { userEarnedP: number; platformEarnedP: number }>();
  for (const r of finRows) {
    finMap.set(r.day, {
      userEarnedP: Number(r.user_earned ?? 0),
      platformEarnedP: Number(r.platform_earned ?? 0),
    });
  }

  const cWhere: string[] = [];
  const cArgs: (string | number)[] = [];
  if (platformId) {
    cWhere.push(`platform_id = ?`);
    cArgs.push(platformId);
  }
  if (sinceIso) {
    cWhere.push(`checkin_date >= ?`);
    cArgs.push(sinceIso.slice(0, 10));
  }
  const checkinRows = (await db
    .prepare(
      `SELECT checkin_date AS day, COUNT(DISTINCT ${platformId ? 'user_id' : "platform_id || ':' || user_id"}) AS active_users
       FROM user_checkins
       ${cWhere.length ? `WHERE ${cWhere.join(' AND ')}` : ''}
       GROUP BY day`
    )
    .all(...cArgs)) as Array<{ day: string; active_users: number }>;

  const checkinMap = new Map<string, number>();
  for (const r of checkinRows) {
    checkinMap.set(r.day, Number(r.active_users ?? 0));
  }

  const allDates = Array.from(
    new Set([...dailyInternal.keys(), ...dailySimAndCpx.keys(), ...finMap.keys(), ...checkinMap.keys()])
  );
  const windowDates = buildDateWindow(days, allDates);

  return windowDates.map((date) => {
    const intPt = dailyInternal.get(date);
    const simPt = dailySimAndCpx.get(date);
    const finPt = finMap.get(date);
    const completed = (intPt?.completed ?? 0) + (simPt?.completed ?? 0);
    const screenedOut = intPt?.screenedOut ?? 0;
    const failedQuality = intPt?.failedQuality ?? 0;
    const userEarnedP =
      finPt && finPt.userEarnedP > 0 ? finPt.userEarnedP : (intPt?.earnedP ?? 0) + (simPt?.earnedP ?? 0);

    return {
      date,
      totalAttempts: completed + screenedOut + failedQuality,
      completed,
      screenedOut,
      failedQuality,
      activeUsers: checkinMap.get(date) ?? 0,
      userEarnedP,
      platformEarnedP: finPt?.platformEarnedP ?? 0,
    };
  });
}

async function queryCommunitySurveyAnalytics(
  platformId?: string,
  sinceIso?: string | null
): Promise<CommunitySurveyAnalyticsSummary> {
  const sWhere: string[] = [`is_community = 1`];
  const sArgs: (string | number)[] = [];
  if (platformId) {
    sWhere.push(`platform_id = ?`);
    sArgs.push(platformId);
  }
  const surveyAgg = (await db
    .prepare(
      `SELECT
        COUNT(*) AS hosted_total,
        COALESCE(SUM(CASE WHEN is_boosted = 0 THEN 1 ELSE 0 END), 0) AS hosted_free,
        COALESCE(SUM(CASE WHEN is_boosted = 1 THEN 1 ELSE 0 END), 0) AS hosted_boosted,
        COALESCE(SUM(CASE WHEN is_active = 1 AND moderation_status = 'active' THEN 1 ELSE 0 END), 0) AS active_count,
        COALESCE(SUM(CASE WHEN moderation_status = 'flagged' OR (flag_count > 0 AND moderation_status = 'active') THEN 1 ELSE 0 END), 0) AS flagged_count,
        COALESCE(SUM(CASE WHEN moderation_status IN ('hidden', 'removed') THEN 1 ELSE 0 END), 0) AS hidden_or_removed_count
       FROM internal_surveys
       WHERE ${sWhere.join(' AND ')}`
    )
    .get(...sArgs)) as {
    hosted_total: number;
    hosted_free: number;
    hosted_boosted: number;
    active_count: number;
    flagged_count: number;
    hidden_or_removed_count: number;
  };

  const rWhere: string[] = [`s.is_community = 1`];
  const rArgs: (string | number)[] = [];
  if (platformId) {
    rWhere.push(`s.platform_id = ?`);
    rArgs.push(platformId);
  }
  if (sinceIso) {
    rWhere.push(`s.created_at >= ?`);
    rArgs.push(sinceIso);
  }
  const spendRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN s.is_boosted = 1 THEN s.host_spend_p ELSE 0 END), 0) AS boost_spend
       FROM internal_surveys s
       WHERE ${rWhere.join(' AND ')}`
    )
    .get(...rArgs)) as { boost_spend: number };

  const cWhere: string[] = [`s.is_community = 1`, `c.outcome = 'completed'`];
  const cArgs: (string | number)[] = [];
  if (platformId) {
    cWhere.push(`c.platform_id = ?`);
    cArgs.push(platformId);
  }
  if (sinceIso) {
    cWhere.push(`c.created_at >= ?`);
    cArgs.push(sinceIso);
  }
  const compRow = (await db
    .prepare(
      `SELECT COUNT(*) AS completions_in_range
       FROM internal_survey_completions c
       JOIN internal_surveys s ON s.id = c.survey_id
       WHERE ${cWhere.join(' AND ')}`
    )
    .get(...cArgs)) as { completions_in_range: number };

  return {
    hostedTotal: Number(surveyAgg?.hosted_total ?? 0),
    hostedFree: Number(surveyAgg?.hosted_free ?? 0),
    hostedBoosted: Number(surveyAgg?.hosted_boosted ?? 0),
    activeCount: Number(surveyAgg?.active_count ?? 0),
    flaggedCount: Number(surveyAgg?.flagged_count ?? 0),
    hiddenOrRemovedCount: Number(surveyAgg?.hidden_or_removed_count ?? 0),
    completionsInRange: Number(compRow?.completions_in_range ?? 0),
    boostSpendPInRange: Number(spendRow?.boost_spend ?? 0),
  };
}

export async function getPlatformAnalyticsSnapshot(
  platformId: string,
  rawTimeframe?: unknown
): Promise<PlatformAnalyticsSnapshot | null> {
  const platform = (await db
    .prepare(`SELECT id, name, currency_symbol FROM platforms WHERE id = ?`)
    .get(platformId)) as { id: string; name: string; currency_symbol: string } | undefined;

  if (!platform) return null;

  const { timeframe, days, sinceIso } = parseAnalyticsTimeframe(rawTimeframe);
  const cohorts = await queryCohortCounts(platformId, sinceIso);
  const { funnel, dailyInternal, dailySimAndCpx } = await querySurveyFunnelAndDaily({
    platformId,
    sinceIso,
  });

  // Positive earnings & platform revenue in period
  const ledgerEarnedRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(
        CASE
          WHEN tx_type IN ('survey_credit', 'perk_credit', 'level_reward', 'referral_bonus') AND amount > 0 THEN amount
          WHEN tx_type = 'admin_adjust' AND amount > 0 THEN amount
          ELSE 0
        END
      ), 0) AS total
      FROM ledger_transactions
      WHERE platform_id = ? ${sinceIso ? 'AND created_at >= ?' : ''}`
    )
    .get(...(sinceIso ? [platformId, sinceIso] : [platformId]))) as { total: number };

  const finRevRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(platform_earned_p), 0) AS total
       FROM platform_financial_ledger
       WHERE platform_id = ? AND entry_type IN ('third_party_revenue', 'third_party_screenout', 'third_party_reversal') ${sinceIso ? 'AND created_at >= ?' : ''}`
    )
    .get(...(sinceIso ? [platformId, sinceIso] : [platformId]))) as { total: number };

  const payoutPaidRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS paid_total
       FROM payout_requests
       WHERE platform_id = ? AND status = 'paid' ${sinceIso ? 'AND processed_at >= ?' : ''}`
    )
    .get(...(sinceIso ? [platformId, sinceIso] : [platformId]))) as { paid_total: number };

  const pendingRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS pending_total
       FROM payout_requests
       WHERE platform_id = ? AND status IN ('pending', 'approved')`
    )
    .get(platformId)) as { pending_total: number };

  const financeSnap = await getPlatformFinanceSnapshot(platformId, { limit: 1 });

  // Per-survey breakdown: native internal surveys + simulated catalog surveys
  const internalSurveys = (await db
    .prepare(
      `SELECT id, title, scope, is_active
       FROM internal_surveys
       WHERE (platform_id = ? OR scope = 'global')
       ORDER BY created_at DESC`
    )
    .all(platformId)) as Array<{ id: string; title: string; scope: string; is_active: number }>;

  const internalSurveyRows: PlatformSurveyBreakdownRow[] = await Promise.all(
    internalSurveys.map(async (s) => {
      const agg = (await db
        .prepare(
          `SELECT
            COUNT(*) AS attempts,
            COALESCE(SUM(CASE WHEN outcome = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
            COALESCE(SUM(CASE WHEN outcome = 'screened_out' THEN 1 ELSE 0 END), 0) AS screened_out,
            COALESCE(SUM(CASE WHEN outcome = 'failed_quality' THEN 1 ELSE 0 END), 0) AS failed_quality,
            COALESCE(SUM(reward_credited), 0) AS user_paid,
            AVG(quality_score) AS avg_quality
           FROM internal_survey_completions
           WHERE survey_id = ? AND platform_id = ? ${sinceIso ? 'AND created_at >= ?' : ''}`
        )
        .get(...(sinceIso ? [s.id, platformId, sinceIso] : [s.id, platformId]))) as {
        attempts: number;
        completed: number;
        screened_out: number;
        failed_quality: number;
        user_paid: number;
        avg_quality: number | null;
      };
      const attempts = Number(agg?.attempts ?? 0);
      const completed = Number(agg?.completed ?? 0);
      return {
        id: s.id,
        title: s.title,
        source: 'internal',
        scope: s.scope,
        attempts,
        completed,
        screenedOut: Number(agg?.screened_out ?? 0),
        failedQuality: Number(agg?.failed_quality ?? 0),
        completionRatePct: pct(completed, attempts),
        userPaidP: Number(agg?.user_paid ?? 0),
        avgQualityScore: agg?.avg_quality !== null && agg?.avg_quality !== undefined ? Math.round(Number(agg.avg_quality)) : null,
        isActive: Boolean(s.is_active),
      };
    })
  );

  const simSurveys = (await db
    .prepare(`SELECT id, title, is_active FROM surveys WHERE platform_id = ? ORDER BY created_at DESC`)
    .all(platformId)) as Array<{ id: string; title: string; is_active: number }>;

  const simSurveyRows: PlatformSurveyBreakdownRow[] = await Promise.all(
    simSurveys.map(async (s) => {
      const agg = (await db
        .prepare(
          `SELECT COUNT(*) AS completed, COALESCE(SUM(amount), 0) AS user_paid
           FROM ledger_transactions
           WHERE platform_id = ? AND tx_type = 'survey_credit' AND reference_type = 'internal_survey' AND reference_id = ? ${sinceIso ? 'AND created_at >= ?' : ''}`
        )
        .get(...(sinceIso ? [platformId, s.id, sinceIso] : [platformId, s.id]))) as {
        completed: number;
        user_paid: number;
      };
      const completed = Number(agg?.completed ?? 0);
      return {
        id: s.id,
        title: s.title,
        source: 'simulated_catalog',
        attempts: completed,
        completed,
        screenedOut: 0,
        failedQuality: 0,
        completionRatePct: completed > 0 ? 100 : 0,
        userPaidP: Number(agg?.user_paid ?? 0),
        avgQualityScore: null,
        isActive: Boolean(s.is_active),
      };
    })
  );

  const topSurveys = [...internalSurveyRows, ...simSurveyRows].sort(
    (a, b) => b.attempts - a.attempts || b.userPaidP - a.userPaidP
  );

  return {
    platformId: platform.id,
    platformName: platform.name,
    currencySymbol: platform.currency_symbol ?? 'P',
    pPerGbp: P_PER_GBP,
    timeframe,
    sinceIso,
    summary: {
      totalUsers: cohorts.totalUsers,
      activeUsersInRange: cohorts.activeUsersInRange,
      newUsersInRange: cohorts.newUsersInRange,
      dau: cohorts.dau,
      wau: cohorts.wau,
      mau: cohorts.mau,
      avgProfileCompletenessPct: cohorts.avgProfileCompletenessPct,
      totalUserEarnedP: Number(ledgerEarnedRow?.total ?? 0),
      totalPlatformEarnedP: Number(finRevRow?.total ?? 0),
      totalPayoutsPaidP: Number(payoutPaidRow?.paid_total ?? 0),
      pendingPayoutsP: Number(pendingRow?.pending_total ?? 0),
    },
    surveys: funnel,
    communitySurveys: await queryCommunitySurveyAnalytics(platformId, sinceIso),
    treasury: {
      masterBalanceP: financeSnap.masterBalanceP,
      availableBalanceP: financeSnap.availableBalanceP,
      totalUserLiabilityP: financeSnap.totalUserLiabilityP,
      healthStatus: financeSnap.healthStatus,
    },
    topSurveys,
    dailySeries: await buildAdminDailySeries({
      platformId,
      sinceIso,
      days,
      dailyInternal,
      dailySimAndCpx,
    }),
    arena: await queryArenaSlot({ platformId, sinceIso, days }),
  };
}

export async function getGlobalAnalyticsSnapshot(rawTimeframe?: unknown): Promise<GlobalAnalyticsSnapshot> {
  const { timeframe, days, sinceIso } = parseAnalyticsTimeframe(rawTimeframe);

  const platformList = (await db
    .prepare(`SELECT id, name, currency_symbol, is_active FROM platforms ORDER BY created_at ASC`)
    .all()) as Array<{ id: string; name: string; currency_symbol: string; is_active: number }>;

  const cohorts = await queryCohortCounts(undefined, sinceIso);
  const { funnel, dailyInternal, dailySimAndCpx } = await querySurveyFunnelAndDaily({ sinceIso });

  const ledgerEarnedRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(
        CASE
          WHEN tx_type IN ('survey_credit', 'perk_credit', 'level_reward', 'referral_bonus') AND amount > 0 THEN amount
          WHEN tx_type = 'admin_adjust' AND amount > 0 THEN amount
          ELSE 0
        END
      ), 0) AS total
      FROM ledger_transactions
      ${sinceIso ? 'WHERE created_at >= ?' : ''}`
    )
    .get(...(sinceIso ? [sinceIso] : []))) as { total: number };

  const finRevRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(platform_earned_p), 0) AS total
       FROM platform_financial_ledger
       WHERE entry_type IN ('third_party_revenue', 'third_party_screenout', 'third_party_reversal') ${sinceIso ? 'AND created_at >= ?' : ''}`
    )
    .get(...(sinceIso ? [sinceIso] : []))) as { total: number };

  const payoutPaidRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS paid_total
       FROM payout_requests
       WHERE status = 'paid' ${sinceIso ? 'AND processed_at >= ?' : ''}`
    )
    .get(...(sinceIso ? [sinceIso] : []))) as { paid_total: number };

  const pendingRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS pending_total
       FROM payout_requests
       WHERE status IN ('pending', 'approved')`
    )
    .get()) as { pending_total: number };

  let totalMasterBalanceP = 0;
  let totalAvailableBalanceP = 0;
  let totalUserLiabilityP = 0;

  const platformRows: GlobalPlatformComparisonRow[] = await Promise.all(
    platformList.map(async (p) => {
      const pSnap = await getPlatformAnalyticsSnapshot(p.id, timeframe);
      if (pSnap) {
        totalMasterBalanceP += pSnap.treasury.masterBalanceP;
        totalAvailableBalanceP += pSnap.treasury.availableBalanceP;
        totalUserLiabilityP += pSnap.treasury.totalUserLiabilityP;
      }
      return {
        platformId: p.id,
        platformName: p.name,
        currencySymbol: p.currency_symbol ?? 'P',
        isActive: Boolean(p.is_active),
        totalUsers: pSnap?.summary.totalUsers ?? 0,
        activeUsersInRange: pSnap?.summary.activeUsersInRange ?? 0,
        totalAttempts: pSnap?.surveys.totalAttempts ?? 0,
        completed: pSnap?.surveys.completed ?? 0,
        screenedOut: pSnap?.surveys.screenedOut ?? 0,
        failedQuality: pSnap?.surveys.failedQuality ?? 0,
        completionRatePct: pSnap?.surveys.completionRatePct ?? 0,
        userEarnedP: pSnap?.summary.totalUserEarnedP ?? 0,
        platformEarnedP: pSnap?.summary.totalPlatformEarnedP ?? 0,
        masterBalanceP: pSnap?.treasury.masterBalanceP ?? 0,
        availableBalanceP: pSnap?.treasury.availableBalanceP ?? 0,
        healthStatus: pSnap?.treasury.healthStatus ?? 'healthy',
      };
    })
  );

  return {
    timeframe,
    sinceIso,
    pPerGbp: P_PER_GBP,
    summary: {
      totalPlatforms: platformList.length,
      activePlatforms: platformList.filter((p) => Boolean(p.is_active)).length,
      totalUsers: cohorts.totalUsers,
      activeUsersInRange: cohorts.activeUsersInRange,
      newUsersInRange: cohorts.newUsersInRange,
      dau: cohorts.dau,
      wau: cohorts.wau,
      mau: cohorts.mau,
      totalUserEarnedP: Number(ledgerEarnedRow?.total ?? 0),
      totalPlatformEarnedP: Number(finRevRow?.total ?? 0),
      totalMasterBalanceP,
      totalAvailableBalanceP,
      totalUserLiabilityP,
      totalPayoutsPaidP: Number(payoutPaidRow?.paid_total ?? 0),
      pendingPayoutsP: Number(pendingRow?.pending_total ?? 0),
    },
    surveys: funnel,
    communitySurveys: await queryCommunitySurveyAnalytics(undefined, sinceIso),
    platforms: platformRows,
    dailySeries: await buildAdminDailySeries({
      sinceIso,
      days,
      dailyInternal,
      dailySimAndCpx,
    }),
    arena: await queryArenaSlot({ sinceIso, days }),
  };
}
