import crypto from 'node:crypto';
import { db, writeAuditLog } from './db.ts';
import { emitActivityFeedEvent } from './activityFeed.ts';
import { grantDropChest } from './drops.ts';
import {
  evaluateSocialRewardEligibility,
  getEffectiveSocialConfig,
  isCleanSurveyCompletion,
} from './socialGuardrails.ts';
import type {
  GroupDropCycleDto,
  GroupDropEligibleMode,
  SocialEconomyConfig,
  UserGroupDropsSummaryDto,
} from './types.ts';

async function checkBoosterPoolFloor(
  platformId: string,
  minPoolFloorsP: SocialEconomyConfig['ceilings']['minPoolFloorsP']
): Promise<{ balanceP: number; floorP: number; paused: boolean }> {
  const row = (await db
    .prepare(`SELECT booster_pool_p AS pool_p FROM platform_treasury WHERE platform_id = ? LIMIT 1`)
    .get(platformId)) as { pool_p: number } | undefined;
  const balanceP = Number(row?.pool_p ?? 0);
  const floorP = Math.max(0, Number(minPoolFloorsP.booster ?? 0));
  return {
    balanceP,
    floorP,
    paused: balanceP < floorP,
  };
}

interface RawCycleRow {
  id: string;
  platform_id: string;
  cycle_number: number;
  status: 'active' | 'boost_live' | 'completed';
  target_clean_surveys: number;
  current_clean_surveys: number;
  boost_pct: number;
  boost_duration_hours: number;
  boost_starts_at: string | null;
  boost_ends_at: string | null;
  eligible_mode: GroupDropEligibleMode;
  min_user_contributions: number;
  completed_at: string | null;
  created_at: string;
}

function toCycleDto(row: RawCycleRow): GroupDropCycleDto {
  const target = Math.max(1, Number(row.target_clean_surveys ?? 1));
  const current = Math.max(0, Number(row.current_clean_surveys ?? 0));
  return {
    id: String(row.id),
    cycleNumber: Number(row.cycle_number ?? 1),
    status: row.status,
    targetCleanSurveys: target,
    currentCleanSurveys: current,
    progressPct: Math.min(100, Math.round((current / target) * 100)),
    boostPct: Math.max(0, Number(row.boost_pct ?? 0)),
    boostDurationHours: Math.max(1, Number(row.boost_duration_hours ?? 48)),
    boostStartsAt: row.boost_starts_at ? String(row.boost_starts_at) : null,
    boostEndsAt: row.boost_ends_at ? String(row.boost_ends_at) : null,
    eligibleMode: row.eligible_mode === 'all_eligible' ? 'all_eligible' : 'contributors_only',
    minUserContributions: Math.max(1, Number(row.min_user_contributions ?? 1)),
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: String(row.created_at),
  };
}

export async function syncGroupDropCycle(
  platformId: string,
  configOverride?: SocialEconomyConfig,
  now: Date = new Date()
): Promise<{
  currentCycle: RawCycleRow | null;
  cooldownUntil: string | null;
  recentCycles: RawCycleRow[];
}> {
  const config = configOverride ?? (await getEffectiveSocialConfig(platformId));
  const gd = config.groupDrops;
  const nowIso = now.toISOString();

  let latest = (await db
    .prepare(`SELECT * FROM group_drop_cycles WHERE platform_id = ? ORDER BY cycle_number DESC LIMIT 1`)
    .get(platformId)) as RawCycleRow | undefined;

  if (
    latest &&
    latest.status === 'boost_live' &&
    latest.boost_ends_at &&
    new Date(latest.boost_ends_at).getTime() <= now.getTime()
  ) {
    const completedAt = latest.boost_ends_at;
    await db
      .prepare(`
        UPDATE group_drop_cycles
        SET status = 'completed',
            completed_at = COALESCE(completed_at, ?)
        WHERE id = ? AND status = 'boost_live'
      `)
      .run(completedAt, latest.id);

    latest = (await db
      .prepare(`SELECT * FROM group_drop_cycles WHERE platform_id = ? ORDER BY cycle_number DESC LIMIT 1`)
      .get(platformId)) as RawCycleRow | undefined;
  }

  let cooldownUntil: string | null = null;
  let currentCycle: RawCycleRow | null = null;

  if (latest && (latest.status === 'active' || latest.status === 'boost_live')) {
    if (latest.status === 'active' && Number(latest.current_clean_surveys ?? 0) === 0 && gd.enabled) {
      await db
        .prepare(`
          UPDATE group_drop_cycles
          SET target_clean_surveys = ?,
              boost_pct = ?,
              boost_duration_hours = ?,
              eligible_mode = ?,
              min_user_contributions = ?
          WHERE id = ? AND status = 'active' AND current_clean_surveys = 0
        `)
        .run(
          gd.targetCleanSurveys,
          gd.boostPct,
          gd.boostDurationHours,
          gd.eligibleMode,
          gd.minUserContributions,
          latest.id
        );
      latest = (await db
        .prepare(`SELECT * FROM group_drop_cycles WHERE id = ? LIMIT 1`)
        .get(latest.id)) as RawCycleRow | undefined;
    }
    currentCycle = latest ?? null;
  } else {
    const cooldownHours = Math.max(0, Number(gd.cooldownHoursAfterBoost ?? 0));
    let inCooldown = false;
    if (latest && latest.status === 'completed' && cooldownHours > 0) {
      const baseAnchor = latest.completed_at || latest.boost_ends_at || latest.created_at;
      const cooldownEndMs = new Date(baseAnchor).getTime() + cooldownHours * 3600_000;
      if (Number.isFinite(cooldownEndMs) && now.getTime() < cooldownEndMs) {
        inCooldown = true;
        cooldownUntil = new Date(cooldownEndMs).toISOString();
      }
    }

    if (gd.enabled && !inCooldown) {
      const nextCycleNumber = Number(latest?.cycle_number ?? 0) + 1;
      await db
        .prepare(`
          INSERT INTO group_drop_cycles (
            id, platform_id, cycle_number, status,
            target_clean_surveys, current_clean_surveys,
            boost_pct, boost_duration_hours,
            eligible_mode, min_user_contributions, created_at
          )
          VALUES (?, ?, ?, 'active', ?, 0, ?, ?, ?, ?, ?)
          ON CONFLICT (platform_id, cycle_number) DO NOTHING
        `)
        .run(
          crypto.randomUUID(),
          platformId,
          nextCycleNumber,
          gd.targetCleanSurveys,
          gd.boostPct,
          gd.boostDurationHours,
          gd.eligibleMode,
          gd.minUserContributions,
          nowIso
        );

      currentCycle = ((await db
        .prepare(`SELECT * FROM group_drop_cycles WHERE platform_id = ? AND cycle_number = ? LIMIT 1`)
        .get(platformId, nextCycleNumber)) as RawCycleRow | undefined) ?? null;
    }
  }

  const recentCycles = (await db
    .prepare(`SELECT * FROM group_drop_cycles WHERE platform_id = ? ORDER BY cycle_number DESC LIMIT 6`)
    .all(platformId)) as RawCycleRow[];

  return { currentCycle, cooldownUntil, recentCycles };
}

export async function recordGroupDropSurveyContribution(params: {
  platformId: string;
  userId: string;
  sourceType: 'internal' | 'cpx';
  sourceRefId: string;
  outcome: string;
  isCommunity?: boolean;
  durationSeconds?: number | null;
  now?: Date;
}): Promise<{ recorded: boolean; unlockedBoost: boolean; cycleNumber?: number }> {
  const now = params.now ?? new Date();
  const config = await getEffectiveSocialConfig(params.platformId);
  const gd = config.groupDrops;
  if (!gd.enabled) {
    return { recorded: false, unlockedBoost: false };
  }

  if (params.isCommunity && config.communitySurveys.excludeFromGroupDrops) {
    return { recorded: false, unlockedBoost: false };
  }

  const cleanOk = isCleanSurveyCompletion({
    outcome: params.outcome,
    isCommunity: params.isCommunity,
    durationSeconds: params.durationSeconds,
    config,
  });
  if (!cleanOk) {
    return { recorded: false, unlockedBoost: false };
  }

  const elig = await evaluateSocialRewardEligibility(params.platformId, params.userId, config);
  if (!elig.eligible) {
    return { recorded: false, unlockedBoost: false };
  }

  const synced = await syncGroupDropCycle(params.platformId, config, now);
  if (!synced.currentCycle || synced.currentCycle.status !== 'active') {
    return { recorded: false, unlockedBoost: false };
  }

  const cycleId = synced.currentCycle.id;
  const nowIso = now.toISOString();

  const txResult = await db.transaction(async () => {
    const cycleRow = (await db
      .prepare(`SELECT * FROM group_drop_cycles WHERE id = ? AND status = 'active' LIMIT 1`)
      .get(cycleId)) as RawCycleRow | undefined;

    if (!cycleRow) {
      return { recorded: false, unlockedBoost: false, cycle: null as RawCycleRow | null };
    }

    const insertContrib = await db
      .prepare(`
        INSERT INTO group_drop_contributions (
          id, platform_id, cycle_id, user_id, source_type, source_ref_id, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (platform_id, source_type, source_ref_id) DO NOTHING
      `)
      .run(
        crypto.randomUUID(),
        params.platformId,
        cycleRow.id,
        params.userId,
        params.sourceType,
        params.sourceRefId,
        nowIso
      );

    if (insertContrib.changes === 0) {
      return { recorded: false, unlockedBoost: false, cycle: cycleRow };
    }

    await db
      .prepare(`
        UPDATE group_drop_cycles
        SET current_clean_surveys = current_clean_surveys + 1
        WHERE id = ? AND status = 'active'
      `)
      .run(cycleRow.id);

    const updated = (await db
      .prepare(`SELECT * FROM group_drop_cycles WHERE id = ? LIMIT 1`)
      .get(cycleRow.id)) as RawCycleRow | undefined;

    if (!updated) {
      return { recorded: true, unlockedBoost: false, cycle: null };
    }

    let unlockedBoost = false;
    if (
      updated.status === 'active' &&
      Number(updated.current_clean_surveys) >= Number(updated.target_clean_surveys)
    ) {
      const durationMs = Math.max(1, Number(updated.boost_duration_hours)) * 3600_000;
      const boostStartsAt = nowIso;
      const boostEndsAt = new Date(now.getTime() + durationMs).toISOString();
      const upd = await db
        .prepare(`
          UPDATE group_drop_cycles
          SET status = 'boost_live',
              boost_starts_at = ?,
              boost_ends_at = ?
          WHERE id = ? AND status = 'active'
        `)
        .run(boostStartsAt, boostEndsAt, updated.id);

      unlockedBoost = upd.changes > 0;
    }

    return { recorded: true, unlockedBoost, cycle: updated };
  });

  if (txResult.unlockedBoost && txResult.cycle) {
    const cycle = txResult.cycle;
    const minContribs = Math.max(1, Number(cycle.min_user_contributions ?? 1));
    const contributors = (await db
      .prepare(`
        SELECT user_id, COUNT(*) AS cnt
        FROM group_drop_contributions
        WHERE platform_id = ? AND cycle_id = ?
        GROUP BY user_id
      `)
      .all(params.platformId, cycle.id)) as Array<{ user_id: string; cnt: number }>;

    for (const c of contributors) {
      // Grant Group Drop Contributor badge cleanly
      await db
        .prepare(`
          INSERT INTO user_badges (
            id, platform_id, user_id, badge_key, tier, title, description, source_type, metadata_json, awarded_at, updated_at
          )
          VALUES (?, ?, ?, 'group_contributor', 'silver', 'Community Catalyst', 'Contributed clean surveys to unlock a platform-wide Group Drop goal.', 'group_drop', ?, ?, ?)
          ON CONFLICT (platform_id, user_id, badge_key) DO NOTHING
        `)
        .run(
          crypto.randomUUID(),
          params.platformId,
          String(c.user_id),
          JSON.stringify({ cycleNumber: cycle.cycle_number }),
          nowIso,
          nowIso
        );

      // Optional bonus Mystery Chests upon unlock for qualifying contributors
      if (
        Number(c.cnt) >= minContribs &&
        gd.bonusChestCount > 0 &&
        gd.bonusChestTableKey
      ) {
        const chestQty = Math.max(0, Math.min(3, Math.floor(gd.bonusChestCount)));
        for (let i = 0; i < chestQty; i += 1) {
          await grantDropChest({
            platformId: params.platformId,
            userId: String(c.user_id),
            sourceType: 'group_drop',
            sourceRefId: cycle.id,
            tableKey: gd.bonusChestTableKey,
            idempotencyKey: `gd_chest_${params.platformId}_${cycle.id}_${c.user_id}_${i + 1}`,
            note: `Group Drop Goal #${cycle.cycle_number} unlocked`,
            configOverride: config,
          });
        }
      }
    }

    await emitActivityFeedEvent({
      platformId: params.platformId,
      userId: params.userId,
      eventType: 'group_drop_win',
      label: `Unlocked Community Goal #${cycle.cycle_number}: +${cycle.boost_pct}% Boost for ${cycle.boost_duration_hours}h!`,
      metricValue: cycle.target_clean_surveys,
      metadata: {
        source: 'group_drop',
        scope: `cycle_${cycle.cycle_number}`,
      },
      dedupeKey: `group_drop_unlock_${cycle.id}`,
      configOverride: config,
      now,
    });
  }

  return {
    recorded: txResult.recorded,
    unlockedBoost: txResult.unlockedBoost,
    cycleNumber: txResult.cycle?.cycle_number,
  };
}

export async function reverseGroupDropSurveyContribution(
  platformId: string,
  sourceType: 'internal' | 'cpx',
  sourceRefId: string
): Promise<void> {
  await db.transaction(async () => {
    const contrib = (await db
      .prepare(`
        SELECT c.id, c.cycle_id, g.status AS cycle_status
        FROM group_drop_contributions c
        INNER JOIN group_drop_cycles g ON g.id = c.cycle_id
        WHERE c.platform_id = ? AND c.source_type = ? AND c.source_ref_id = ?
        LIMIT 1
      `)
      .get(platformId, sourceType, sourceRefId)) as
      | { id: string; cycle_id: string; cycle_status: string }
      | undefined;

    if (!contrib) return;

    const del = await db
      .prepare(`DELETE FROM group_drop_contributions WHERE id = ?`)
      .run(contrib.id);

    if (del.changes > 0 && contrib.cycle_status === 'active') {
      await db
        .prepare(`
          UPDATE group_drop_cycles
          SET current_clean_surveys = CASE
            WHEN current_clean_surveys > 0 THEN current_clean_surveys - 1
            ELSE 0
          END
          WHERE id = ? AND status = 'active'
        `)
        .run(contrib.cycle_id);
    }
  });
}

export async function getUserGroupDropsSummary(
  platformId: string,
  userId: string,
  now: Date = new Date()
): Promise<UserGroupDropsSummaryDto> {
  const config = await getEffectiveSocialConfig(platformId);
  const gd = config.groupDrops;
  const synced = await syncGroupDropCycle(platformId, config, now);
  const active = synced.currentCycle;

  let userContributionsInCycle = 0;
  if (active) {
    const row = (await db
      .prepare(`
        SELECT COUNT(*) AS cnt
        FROM group_drop_contributions
        WHERE platform_id = ? AND cycle_id = ? AND user_id = ?
      `)
      .get(platformId, active.id, userId)) as { cnt: number } | undefined;
    userContributionsInCycle = Number(row?.cnt ?? 0);
  }

  const floorCheck = await checkBoosterPoolFloor(platformId, config.ceilings.minPoolFloorsP);
  const elig = await evaluateSocialRewardEligibility(platformId, userId, config);

  let userQualified = false;
  let boostActiveForUser = false;
  let boostPctForUser = 0;
  let boostEndsAt: string | null = null;

  if (active) {
    const minContribs = Math.max(1, Number(active.min_user_contributions ?? 1));
    userQualified =
      elig.eligible &&
      (active.eligible_mode === 'all_eligible' || userContributionsInCycle >= minContribs);

    if (
      active.status === 'boost_live' &&
      active.boost_ends_at &&
      new Date(active.boost_ends_at).getTime() > now.getTime()
    ) {
      boostEndsAt = active.boost_ends_at;
      if (gd.enabled && userQualified && !floorCheck.paused) {
        boostActiveForUser = Number(active.boost_pct ?? 0) > 0;
        boostPctForUser = Number(active.boost_pct ?? 0);
      }
    }
  }

  return {
    enabled: gd.enabled,
    activeCycle: active ? toCycleDto(active) : null,
    cooldownUntil: synced.cooldownUntil,
    boostActiveForUser,
    boostPctForUser,
    boostEndsAt,
    pausedBelowFloor: floorCheck.paused,
    userContributionsInCycle,
    userQualified,
    recentCycles: synced.recentCycles.map(toCycleDto),
  };
}

export async function getAdminGroupDropsOverview(platformId: string) {
  const config = await getEffectiveSocialConfig(platformId);
  const synced = await syncGroupDropCycle(platformId, config);
  const floorCheck = await checkBoosterPoolFloor(platformId, config.ceilings.minPoolFloorsP);

  let uniqueContributors = 0;
  if (synced.currentCycle) {
    const row = (await db
      .prepare(`
        SELECT COUNT(DISTINCT user_id) AS cnt
        FROM group_drop_contributions
        WHERE platform_id = ? AND cycle_id = ?
      `)
      .get(platformId, synced.currentCycle.id)) as { cnt: number } | undefined;
    uniqueContributors = Number(row?.cnt ?? 0);
  }

  return {
    enabled: config.groupDrops.enabled,
    boosterPoolP: floorCheck.balanceP,
    boosterFloorP: floorCheck.floorP,
    pausedBelowFloor: floorCheck.paused,
    cooldownUntil: synced.cooldownUntil,
    uniqueContributorsInCurrent: uniqueContributors,
    activeCycle: synced.currentCycle ? toCycleDto(synced.currentCycle) : null,
    recentCycles: synced.recentCycles.map(toCycleDto),
  };
}

export async function adminResetGroupDropCycle(
  platformId: string,
  staffId: string
): Promise<{
  previousCycleNumber: number | null;
  newCycle: GroupDropCycleDto | null;
}> {
  const now = new Date();
  const nowIso = now.toISOString();
  const config = await getEffectiveSocialConfig(platformId);
  const gd = config.groupDrops;

  const latest = (await db
    .prepare(`SELECT * FROM group_drop_cycles WHERE platform_id = ? ORDER BY cycle_number DESC LIMIT 1`)
    .get(platformId)) as RawCycleRow | undefined;

  if (latest && (latest.status === 'active' || latest.status === 'boost_live')) {
    await db
      .prepare(`
        UPDATE group_drop_cycles
        SET status = 'completed',
            completed_at = COALESCE(completed_at, ?)
        WHERE id = ?
      `)
      .run(nowIso, latest.id);
  }

  let newCycle: GroupDropCycleDto | null = null;
  if (gd.enabled) {
    const nextNumber = Number(latest?.cycle_number ?? 0) + 1;
    const newId = crypto.randomUUID();
    await db
      .prepare(`
        INSERT INTO group_drop_cycles (
          id, platform_id, cycle_number, status,
          target_clean_surveys, current_clean_surveys,
          boost_pct, boost_duration_hours,
          eligible_mode, min_user_contributions, created_at
        )
        VALUES (?, ?, ?, 'active', ?, 0, ?, ?, ?, ?, ?)
      `)
      .run(
        newId,
        platformId,
        nextNumber,
        gd.targetCleanSurveys,
        gd.boostPct,
        gd.boostDurationHours,
        gd.eligibleMode,
        gd.minUserContributions,
        nowIso
      );
    const created = (await db
      .prepare(`SELECT * FROM group_drop_cycles WHERE id = ? LIMIT 1`)
      .get(newId)) as RawCycleRow | undefined;
    if (created) newCycle = toCycleDto(created);
  }

  await writeAuditLog({
    actorType: 'staff',
    actorId: staffId,
    platformId,
    action: 'group_drops.cycle_reset',
    targetType: 'group_drop_cycle',
    targetId: newCycle?.id ?? latest?.id ?? 'none',
    diff: {
      previousCycleNumber: latest?.cycle_number ?? null,
      newCycleNumber: newCycle?.cycleNumber ?? null,
    },
  });

  return {
    previousCycleNumber: latest?.cycle_number ?? null,
    newCycle,
  };
}
