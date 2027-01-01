import crypto from 'node:crypto';
import { db, writeAuditLog } from './db.ts';
import { executeAtomicLedgerMutation } from './ledger.ts';
import { recordPlatformFinanceEvent } from './finance.ts';
import { emitActivityFeedEvent } from './activityFeed.ts';
import {
  computeCappedSocialBonusP,
  evaluateSocialRewardEligibility,
  getCurrentWindowBounds,
  getEffectiveSocialConfig,
} from './socialGuardrails.ts';
import type {
  DropAuditLogDto,
  DropGrantDto,
  DropRewardType,
  DropRollResult,
  DropSourceType,
  DropTableEntry,
  SocialEconomyConfig,
  UserDropsSummaryDto,
  UserInventoryItemDto,
} from './types.ts';

export class DropError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DropError';
    this.status = status;
    this.code = code;
  }
}

const POOL_COLUMN_MAP: Record<'perks' | 'reserve', 'perks_pool_p' | 'reserve_pool_p'> = {
  perks: 'perks_pool_p',
  reserve: 'reserve_pool_p',
};

function safeJson<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

async function getPoolState(platformId: string, poolKey: 'perks' | 'reserve', config: SocialEconomyConfig) {
  const col = POOL_COLUMN_MAP[poolKey];
  const row = (await db
    .prepare(`SELECT ${col} AS pool_p FROM platform_treasury WHERE platform_id = ? LIMIT 1`)
    .get(platformId)) as { pool_p: number } | undefined;
  const balanceP = Number(row?.pool_p ?? 0);
  const floorP = Math.max(0, Number(config.ceilings.minPoolFloorsP[poolKey] ?? 0));
  return {
    balanceP,
    floorP,
    belowFloor: balanceP < floorP,
    headroomP: Math.max(0, balanceP - floorP),
  };
}

function pickWeightedEntry(entries: DropTableEntry[]): {
  entry: DropTableEntry;
  rngTicket: number;
  totalWeight: number;
  snapshot: Record<string, number>;
} | null {
  const valid = entries.filter((e) => e.enabled && Number.isFinite(e.weight) && e.weight > 0);
  if (valid.length === 0) return null;

  const totalWeight = valid.reduce((sum, e) => sum + Math.floor(e.weight), 0);
  if (totalWeight <= 0) return null;

  const rngTicket = crypto.randomInt(0, totalWeight);
  let cursor = 0;
  let chosen = valid[valid.length - 1];
  for (const e of valid) {
    cursor += Math.floor(e.weight);
    if (rngTicket < cursor) {
      chosen = e;
      break;
    }
  }

  const snapshot: Record<string, number> = {};
  for (const e of valid) {
    snapshot[e.key] = Math.floor(e.weight);
  }
  return { entry: chosen, rngTicket, totalWeight, snapshot };
}

function mapGrantRow(row: Record<string, unknown>): DropGrantDto {
  const rollRaw = row.roll_result_json;
  return {
    id: String(row.id),
    tableKey: String(row.table_key ?? 'default'),
    sourceType: String(row.source_type) as DropSourceType,
    sourceRefId: row.source_ref_id ? String(row.source_ref_id) : null,
    status: String(row.status) as DropGrantDto['status'],
    note: row.note ? String(row.note) : null,
    rollResult: rollRaw ? safeJson<DropRollResult | null>(rollRaw, null) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    openedAt: row.opened_at ? String(row.opened_at) : null,
    createdAt: String(row.created_at),
  };
}

function mapInventoryRow(row: Record<string, unknown>): UserInventoryItemDto {
  return {
    id: String(row.id),
    itemType: String(row.item_type) as UserInventoryItemDto['itemType'],
    label: String(row.label),
    valueNum: Number(row.value_num ?? 0),
    quantity: Number(row.quantity ?? 1),
    remainingUses: Number(row.remaining_uses ?? 1),
    status: String(row.status) as UserInventoryItemDto['status'],
    activatedAt: row.activated_at ? String(row.activated_at) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at),
  };
}

async function expireOldBoostsForUser(platformId: string, userId: string, nowIso: string): Promise<void> {
  await db
    .prepare(`
      UPDATE user_reward_inventory
      SET status = 'expired'
      WHERE platform_id = ? AND user_id = ? AND item_type = 'boost_24h'
        AND status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?
    `)
    .run(platformId, userId, nowIso);
}

export async function getActiveTimedBoostForUser(
  platformId: string,
  userId: string
): Promise<{ itemId: string; label: string; pct: number; expiresAt: string } | null> {
  const nowIso = new Date().toISOString();
  const row = (await db
    .prepare(`
      SELECT id, label, value_num, expires_at
      FROM user_reward_inventory
      WHERE platform_id = ? AND user_id = ? AND item_type = 'boost_24h'
        AND status = 'active' AND activated_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > ?
      ORDER BY activated_at ASC
      LIMIT 1
    `)
    .get(platformId, userId, nowIso)) as
    | { id: string; label: string; value_num: number; expires_at: string }
    | undefined;

  if (!row) return null;
  const pct = Math.max(0, Math.floor(Number(row.value_num ?? 0)));
  if (pct <= 0) return null;
  return {
    itemId: row.id,
    label: row.label,
    pct,
    expiresAt: row.expires_at,
  };
}

async function writeDropAudit(params: {
  platformId: string;
  grantId: string;
  userId: string;
  tableKey: string;
  sourceType: string;
  action: string;
  rolledEntryKey?: string | null;
  rewardType?: string | null;
  requestedValue?: number | null;
  awardedValue?: number | null;
  weightSnapshot?: Record<string, number> | null;
  cappedReasons?: string[];
  poolBalanceAfterP?: number | null;
  rngTicket?: number | null;
  createdAt?: string;
}): Promise<void> {
  try {
    await db
      .prepare(`
        INSERT INTO drop_audit_log (
          id, platform_id, grant_id, user_id, table_key, source_type, action,
          rolled_entry_key, reward_type, requested_value, awarded_value,
          weight_snapshot_json, capped_reasons_json, pool_balance_after_p, rng_ticket, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        crypto.randomUUID(),
        params.platformId,
        params.grantId,
        params.userId,
        params.tableKey,
        params.sourceType,
        params.action,
        params.rolledEntryKey ?? null,
        params.rewardType ?? null,
        params.requestedValue ?? null,
        params.awardedValue ?? null,
        JSON.stringify(params.weightSnapshot ?? {}),
        JSON.stringify(params.cappedReasons ?? []),
        params.poolBalanceAfterP ?? null,
        params.rngTicket ?? null,
        params.createdAt ?? new Date().toISOString()
      );
  } catch (err) {
    console.warn('[drops] audit insert failed:', err instanceof Error ? err.message : err);
  }
}

export async function grantDropChest(params: {
  platformId: string;
  userId: string;
  sourceType: DropSourceType;
  sourceRefId?: string | null;
  tableKey?: string;
  idempotencyKey: string;
  grantedBy?: string | null;
  note?: string | null;
  expiresInHours?: number;
  configOverride?: SocialEconomyConfig;
}): Promise<{ granted: boolean; duplicate: boolean; grantId?: string; reason?: string }> {
  const config = params.configOverride ?? (await getEffectiveSocialConfig(params.platformId));
  const tableKey = (params.tableKey || 'default').trim().slice(0, 60) || 'default';
  const now = new Date();
  const nowIso = now.toISOString();

  if (!config.drops.enabled) {
    return { granted: false, duplicate: false, reason: 'drops_disabled' };
  }

  const elig = await evaluateSocialRewardEligibility(params.platformId, params.userId, config);
  if (!elig.eligible) {
    await writeDropAudit({
      platformId: params.platformId,
      grantId: `blocked_${crypto.randomUUID().slice(0, 8)}`,
      userId: params.userId,
      tableKey,
      sourceType: params.sourceType,
      action: 'blocked_ineligible',
      cappedReasons: elig.reasons,
      createdAt: nowIso,
    });
    return { granted: false, duplicate: false, reason: 'ineligible' };
  }

  const existing = (await db
    .prepare(`SELECT id FROM drop_grants WHERE platform_id = ? AND idempotency_key = ? LIMIT 1`)
    .get(params.platformId, params.idempotencyKey)) as { id: string } | undefined;

  if (existing) {
    return { granted: true, duplicate: true, grantId: existing.id };
  }

  const grantId = crypto.randomUUID();
  const expiresAt =
    typeof params.expiresInHours === 'number' && params.expiresInHours > 0
      ? new Date(now.getTime() + params.expiresInHours * 3_600_000).toISOString()
      : null;

  const insertRes = await db
    .prepare(`
      INSERT INTO drop_grants (
        id, platform_id, user_id, table_key, source_type, source_ref_id,
        status, idempotency_key, granted_by, note, expires_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, 'sealed', ?, ?, ?, ?, ?)
      ON CONFLICT (platform_id, idempotency_key) DO NOTHING
    `)
    .run(
      grantId,
      params.platformId,
      params.userId,
      tableKey,
      params.sourceType,
      params.sourceRefId ?? null,
      params.idempotencyKey,
      params.grantedBy ?? null,
      params.note ? String(params.note).slice(0, 200) : null,
      expiresAt,
      nowIso
    );

  if (insertRes.changes === 0) {
    const raced = (await db
      .prepare(`SELECT id FROM drop_grants WHERE platform_id = ? AND idempotency_key = ? LIMIT 1`)
      .get(params.platformId, params.idempotencyKey)) as { id: string } | undefined;
    return { granted: true, duplicate: true, grantId: raced?.id };
  }

  await writeDropAudit({
    platformId: params.platformId,
    grantId,
    userId: params.userId,
    tableKey,
    sourceType: params.sourceType,
    action: 'granted',
    createdAt: nowIso,
  });

  return { granted: true, duplicate: false, grantId };
}

export async function openDropGrant(params: {
  platformId: string;
  userId: string;
  grantId: string;
  now?: Date;
}): Promise<{ grant: DropGrantDto; rollResult: DropRollResult; alreadyOpened: boolean }> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const config = await getEffectiveSocialConfig(params.platformId);
  const dropsCfg = config.drops;

  const grantRow = (await db
    .prepare(`SELECT * FROM drop_grants WHERE platform_id = ? AND id = ? AND user_id = ? LIMIT 1`)
    .get(params.platformId, params.grantId, params.userId)) as Record<string, unknown> | undefined;

  if (!grantRow) {
    throw new DropError(404, 'DROP_NOT_FOUND', 'Mystery chest not found.');
  }

  if (String(grantRow.status) === 'opened' && grantRow.roll_result_json) {
    const parsed = safeJson<DropRollResult>(grantRow.roll_result_json, {
      entryKey: 'unknown',
      label: 'Opened reward',
      rewardType: 'bonus_xp',
      rarity: 'common',
      requestedValue: 0,
      awardedValue: 0,
      cappedReasons: [],
      fallbackUsed: false,
      poolBreachedFloor: false,
      rolledAt: String(grantRow.opened_at ?? nowIso),
    });
    return { grant: mapGrantRow(grantRow), rollResult: parsed, alreadyOpened: true };
  }

  if (String(grantRow.status) !== 'sealed') {
    throw new DropError(409, 'DROP_UNAVAILABLE', `This chest is already ${String(grantRow.status)}.`);
  }

  if (grantRow.expires_at && new Date(String(grantRow.expires_at)).getTime() <= now.getTime()) {
    await db
      .prepare(`UPDATE drop_grants SET status = 'expired' WHERE id = ? AND platform_id = ? AND status = 'sealed'`)
      .run(params.grantId, params.platformId);
    throw new DropError(410, 'DROP_EXPIRED', 'This mystery chest has expired.');
  }

  if (!dropsCfg.enabled) {
    throw new DropError(503, 'DROPS_DISABLED', 'Mystery drops are temporarily paused — please try again soon.');
  }

  const elig = await evaluateSocialRewardEligibility(params.platformId, params.userId, config);
  if (!elig.eligible) {
    await writeDropAudit({
      platformId: params.platformId,
      grantId: params.grantId,
      userId: params.userId,
      tableKey: String(grantRow.table_key ?? 'default'),
      sourceType: String(grantRow.source_type),
      action: 'blocked_ineligible',
      cappedReasons: elig.reasons,
      createdAt: nowIso,
    });
    throw new DropError(403, 'DROPS_INELIGIBLE', 'Mystery drops are paused for this account.');
  }

  // Daily / weekly open caps (chest remains safely sealed when capped)
  const dailyWindow = getCurrentWindowBounds('daily', config.cadences, now);
  const weeklyWindow = getCurrentWindowBounds('weekly', config.cadences, now);
  const dailyCountRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM drop_grants
      WHERE platform_id = ? AND user_id = ? AND status = 'opened'
        AND opened_at >= ? AND opened_at < ?
    `)
    .get(params.platformId, params.userId, dailyWindow.startIso, dailyWindow.endIso)) as { cnt: number } | undefined;
  const weeklyCountRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM drop_grants
      WHERE platform_id = ? AND user_id = ? AND status = 'opened'
        AND opened_at >= ? AND opened_at < ?
    `)
    .get(params.platformId, params.userId, weeklyWindow.startIso, weeklyWindow.endIso)) as { cnt: number } | undefined;

  const dailyOpened = Number(dailyCountRow?.cnt ?? 0);
  const weeklyOpened = Number(weeklyCountRow?.cnt ?? 0);
  if (dailyOpened >= dropsCfg.maxDropsPerUserPerDay) {
    await writeDropAudit({
      platformId: params.platformId,
      grantId: params.grantId,
      userId: params.userId,
      tableKey: String(grantRow.table_key ?? 'default'),
      sourceType: String(grantRow.source_type),
      action: 'blocked_cap',
      cappedReasons: ['drop_daily_cap'],
      createdAt: nowIso,
    });
    throw new DropError(
      429,
      'DROP_DAILY_CAP',
      'You reached your daily chest limit. Your sealed chest is safe — open it tomorrow!'
    );
  }
  if (weeklyOpened >= dropsCfg.maxDropsPerUserPerWeek) {
    await writeDropAudit({
      platformId: params.platformId,
      grantId: params.grantId,
      userId: params.userId,
      tableKey: String(grantRow.table_key ?? 'default'),
      sourceType: String(grantRow.source_type),
      action: 'blocked_cap',
      cappedReasons: ['drop_weekly_cap'],
      createdAt: nowIso,
    });
    throw new DropError(
      429,
      'DROP_WEEKLY_CAP',
      'You reached your weekly chest limit. Your sealed chest is safe — open it next week!'
    );
  }

  // Validate drop table before touching status
  const primaryPick = pickWeightedEntry(dropsCfg.entries);
  if (!primaryPick) {
    throw new DropError(
      503,
      'DROP_TABLE_EMPTY',
      'Rewards are temporarily refreshing — please try again soon.'
    );
  }

  const fundingPool = dropsCfg.fundingPool;
  const poolStateBefore = await getPoolState(params.platformId, fundingPool, config);

  // Under pay_full_then_pause, once pool is ALREADY below floor (or minus), pause new openings cleanly
  if (dropsCfg.floorFallbackMode === 'pay_full_then_pause' && poolStateBefore.belowFloor) {
    await writeDropAudit({
      platformId: params.platformId,
      grantId: params.grantId,
      userId: params.userId,
      tableKey: String(grantRow.table_key ?? 'default'),
      sourceType: String(grantRow.source_type),
      action: 'blocked_pool_floor',
      cappedReasons: [`pool_below_floor_${fundingPool}`],
      poolBalanceAfterP: poolStateBefore.balanceP,
      createdAt: nowIso,
    });
    throw new DropError(
      503,
      'DROPS_POOL_REPLENISHING',
      'Rewards are temporarily refreshing — please try again soon.'
    );
  }

  let chosenEntry: DropTableEntry = primaryPick.entry;
  let rngTicket = primaryPick.rngTicket;
  let weightSnapshot = primaryPick.snapshot;
  let fallbackUsed = false;
  let poolBreachedFloor = false;
  const cappedReasons: string[] = [];

  let requestedValue = Math.max(0, Math.floor(chosenEntry.value));
  let awardedValue = requestedValue;

  if (chosenEntry.rewardType === 'bonus_p') {
    if (dropsCfg.floorFallbackMode === 'pay_full_then_pause') {
      // Pay full rolled amount so the user never suffers when pool was healthy before open;
      // if this pushes the pool below floor (or negative), alert admins and pause subsequent opens.
      if (poolStateBefore.balanceP - awardedValue < poolStateBefore.floorP) {
        poolBreachedFloor = true;
        cappedReasons.push(`pool_floor_breached_${fundingPool}`);
      }
    } else if (dropsCfg.floorFallbackMode === 'reroll_non_cash') {
      const capCheck = await computeCappedSocialBonusP({
        platformId: params.platformId,
        userId: params.userId,
        requestedBonusP: requestedValue,
        poolKey: fundingPool,
        configOverride: config,
        now,
      });
      if (capCheck.allowedBonusP < requestedValue) {
        const nonCashPick = pickWeightedEntry(
          dropsCfg.entries.filter((e) => e.rewardType !== 'bonus_p')
        );
        fallbackUsed = true;
        cappedReasons.push(...capCheck.cappedReasons);
        if (nonCashPick) {
          chosenEntry = nonCashPick.entry;
          rngTicket = nonCashPick.rngTicket;
          weightSnapshot = nonCashPick.snapshot;
          requestedValue = Math.max(0, Math.floor(chosenEntry.value));
          awardedValue = requestedValue;
        } else {
          chosenEntry = {
            key: 'fallback_xp',
            label: `+${dropsCfg.fallbackXp} XP`,
            rewardType: 'bonus_xp',
            value: Math.max(0, Math.floor(dropsCfg.fallbackXp)),
            weight: 1,
            rarity: 'common',
            enabled: true,
          };
          awardedValue = chosenEntry.value;
        }
      }
    } else {
      // partial_or_zero
      const capCheck = await computeCappedSocialBonusP({
        platformId: params.platformId,
        userId: params.userId,
        requestedBonusP: requestedValue,
        poolKey: fundingPool,
        configOverride: config,
        now,
      });
      awardedValue = capCheck.allowedBonusP;
      if (capCheck.cappedReasons.length > 0) {
        cappedReasons.push(...capCheck.cappedReasons);
      }
    }
  }

  const initialRollResult: DropRollResult = {
    entryKey: chosenEntry.key,
    label: chosenEntry.label,
    rewardType: chosenEntry.rewardType as DropRewardType,
    rarity: chosenEntry.rarity,
    requestedValue,
    awardedValue,
    ...(chosenEntry.rewardType === 'boost_24h'
      ? { durationHours: Math.max(1, Math.min(168, Math.floor(chosenEntry.durationHours ?? 24))) }
      : {}),
    cappedReasons,
    fallbackUsed,
    poolBreachedFloor,
    inventoryItemId: null,
    ledgerTxId: null,
    rolledAt: nowIso,
  };

  // Atomic transition sealed -> opened inside a transaction to prevent double-roll race conditions
  const claimed = await db.transaction(async () => {
    const res = await db
      .prepare(`
        UPDATE drop_grants
        SET status = 'opened', opened_at = ?, roll_result_json = ?
        WHERE id = ? AND platform_id = ? AND user_id = ? AND status = 'sealed'
      `)
      .run(nowIso, JSON.stringify(initialRollResult), params.grantId, params.platformId, params.userId);
    return res.changes > 0;
  });

  if (!claimed) {
    const racedRow = (await db
      .prepare(`SELECT * FROM drop_grants WHERE platform_id = ? AND id = ? AND user_id = ? LIMIT 1`)
      .get(params.platformId, params.grantId, params.userId)) as Record<string, unknown>;
    const existingResult = safeJson<DropRollResult>(racedRow.roll_result_json, initialRollResult);
    return { grant: mapGrantRow(racedRow), rollResult: existingResult, alreadyOpened: true };
  }

  // Fulfill reward
  let poolBalanceAfterP: number | null = poolStateBefore.balanceP;
  if (chosenEntry.rewardType === 'bonus_p' && awardedValue > 0) {
    const tx = await executeAtomicLedgerMutation({
      platformId: params.platformId,
      userId: params.userId,
      txType: 'drop_reward',
      amount: awardedValue,
      referenceType: 'drop_grant',
      referenceId: params.grantId,
      idempotencyKey: `drop_open_${params.grantId}`,
      skipLevelAutoGrant: true,
      metadata: {
        entryKey: chosenEntry.key,
        label: chosenEntry.label,
        sourceType: grantRow.source_type,
      },
    });
    initialRollResult.ledgerTxId = tx.id;

    if (!tx.duplicate) {
      await recordPlatformFinanceEvent({
        platformId: params.platformId,
        entryType: 'drop_reward_payout',
        category: 'perk',
        masterDeltaP: 0,
        userDeltaP: awardedValue,
        poolDeltas: { [fundingPool]: -awardedValue, users: awardedValue },
        userId: params.userId,
        referenceType: 'drop_grant',
        referenceId: params.grantId,
        note: `Mystery Drop (${chosenEntry.label}): ${fundingPool} -P${awardedValue} → Users +P${awardedValue}${poolBreachedFloor ? ' [POOL FLOOR BREACHED]' : ''}`,
        idempotencyKey: `fin_drop_open_${params.grantId}`,
        metadata: {
          entryKey: chosenEntry.key,
          sourceType: grantRow.source_type,
          poolBreachedFloor,
          cappedReasons,
        },
      });
    }
    poolBalanceAfterP = poolStateBefore.balanceP - awardedValue;
  } else if (chosenEntry.rewardType === 'bonus_xp' && awardedValue > 0) {
    const tx = await executeAtomicLedgerMutation({
      platformId: params.platformId,
      userId: params.userId,
      txType: 'drop_reward',
      amount: 0,
      xpDelta: awardedValue,
      referenceType: 'drop_grant',
      referenceId: params.grantId,
      idempotencyKey: `drop_open_${params.grantId}`,
      metadata: {
        entryKey: chosenEntry.key,
        label: chosenEntry.label,
        sourceType: grantRow.source_type,
      },
    });
    initialRollResult.ledgerTxId = tx.id;
  } else if (
    chosenEntry.rewardType === 'boost_24h' ||
    chosenEntry.rewardType === 'fee_free_payout_voucher' ||
    chosenEntry.rewardType === 'streak_shield' ||
    chosenEntry.rewardType === 'arena_ticket'
  ) {
    const invId = crypto.randomUUID();
    const qty = chosenEntry.rewardType === 'streak_shield' || chosenEntry.rewardType === 'fee_free_payout_voucher'
      ? Math.max(1, awardedValue || 1)
      : 1;
    await db
      .prepare(`
        INSERT INTO user_reward_inventory (
          id, platform_id, user_id, item_type, label, value_num,
          quantity, remaining_uses, status, source_grant_id, metadata_json,
          activated_at, expires_at, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL, NULL, ?)
      `)
      .run(
        invId,
        params.platformId,
        params.userId,
        chosenEntry.rewardType,
        chosenEntry.label,
        awardedValue,
        qty,
        qty,
        params.grantId,
        JSON.stringify({
          entryKey: chosenEntry.key,
          rarity: chosenEntry.rarity,
          ...(chosenEntry.rewardType === 'boost_24h'
            ? { durationHours: initialRollResult.durationHours ?? 24 }
            : {}),
        }),
        nowIso
      );
    initialRollResult.inventoryItemId = invId;
  }

  // Persist final roll result with ledgerTxId / inventoryItemId
  await db
    .prepare(`UPDATE drop_grants SET roll_result_json = ? WHERE id = ? AND platform_id = ?`)
    .run(JSON.stringify(initialRollResult), params.grantId, params.platformId);

  // Append immutable audit row
  await writeDropAudit({
    platformId: params.platformId,
    grantId: params.grantId,
    userId: params.userId,
    tableKey: String(grantRow.table_key ?? 'default'),
    sourceType: String(grantRow.source_type),
    action: poolBreachedFloor ? 'pool_floor_breached' : fallbackUsed ? 'fallback_applied' : 'opened',
    rolledEntryKey: chosenEntry.key,
    rewardType: chosenEntry.rewardType,
    requestedValue,
    awardedValue,
    weightSnapshot,
    cappedReasons,
    poolBalanceAfterP,
    rngTicket,
    createdAt: nowIso,
  });

  if (poolBreachedFloor) {
    console.warn(
      `[ALARM][drops] Platform ${params.platformId} ${fundingPool} pool breached floor after drop ${params.grantId}! Balance after: P${poolBalanceAfterP}, floor: P${poolStateBefore.floorP}. New drops paused until topped up.`
    );
    await writeAuditLog({
      actorType: 'system',
      actorId: 'drop_engine',
      platformId: params.platformId,
      action: 'drops.pool_floor_breached',
      targetType: 'platform_treasury',
      targetId: fundingPool,
      diff: {
        grantId: params.grantId,
        poolBalanceAfterP,
        poolFloorP: poolStateBefore.floorP,
        awardedValue,
      },
    });
  }

  // Optional Activity Feed shout-out
  if (
    dropsCfg.emitToActivityFeed &&
    (Boolean(chosenEntry.announceInFeed) ||
      (chosenEntry.rewardType === 'bonus_p' && awardedValue >= dropsCfg.minFeedPayoutP))
  ) {
    await emitActivityFeedEvent({
      platformId: params.platformId,
      userId: params.userId,
      eventType: 'drop_win',
      amountP: chosenEntry.rewardType === 'bonus_p' ? awardedValue : null,
      amountXp: chosenEntry.rewardType === 'bonus_xp' ? awardedValue : null,
      label: `opened ${chosenEntry.label}`,
      metadata: {
        source: String(grantRow.source_type),
      },
      dedupeKey: `drop_win_${params.grantId}`,
      configOverride: config,
      now,
    });
  }

  const finalRow = (await db
    .prepare(`SELECT * FROM drop_grants WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(params.platformId, params.grantId)) as Record<string, unknown>;

  return {
    grant: mapGrantRow(finalRow),
    rollResult: initialRollResult,
    alreadyOpened: false,
  };
}

export async function grantAndOpenDrop(params: Parameters<typeof grantDropChest>[0]) {
  const granted = await grantDropChest(params);
  if (!granted.granted || !granted.grantId) {
    return { granted: false, reason: granted.reason ?? 'not_granted' as const };
  }
  const opened = await openDropGrant({
    platformId: params.platformId,
    userId: params.userId,
    grantId: granted.grantId,
  });
  return { granted: true, duplicate: granted.duplicate, ...opened };
}

export async function activateBoostInventoryItem(params: {
  platformId: string;
  userId: string;
  itemId: string;
}): Promise<UserInventoryItemDto> {
  const now = new Date();
  const nowIso = now.toISOString();
  await expireOldBoostsForUser(params.platformId, params.userId, nowIso);

  const activeExisting = (await db
    .prepare(`
      SELECT id, expires_at FROM user_reward_inventory
      WHERE platform_id = ? AND user_id = ? AND item_type = 'boost_24h'
        AND status = 'active' AND activated_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > ?
      LIMIT 1
    `)
    .get(params.platformId, params.userId, nowIso)) as { id: string; expires_at: string } | undefined;

  if (activeExisting) {
    throw new DropError(
      409,
      'BOOST_ALREADY_ACTIVE',
      'You already have an active timed boost. You can activate another once it expires.'
    );
  }

  const itemRow = (await db
    .prepare(`
      SELECT * FROM user_reward_inventory
      WHERE platform_id = ? AND user_id = ? AND id = ? AND item_type = 'boost_24h'
      LIMIT 1
    `)
    .get(params.platformId, params.userId, params.itemId)) as Record<string, unknown> | undefined;

  if (!itemRow) {
    throw new DropError(404, 'BOOST_ITEM_NOT_FOUND', 'Boost item not found in your inventory.');
  }
  if (String(itemRow.status) !== 'active' || itemRow.activated_at) {
    throw new DropError(409, 'BOOST_ALREADY_USED', 'This boost item has already been activated or expired.');
  }

  const meta = safeJson<{ durationHours?: number }>(itemRow.metadata_json, {});
  const durationHours = Math.max(1, Math.min(168, Math.floor(meta.durationHours ?? 24)));
  const expiresAt = new Date(now.getTime() + durationHours * 3_600_000).toISOString();

  const updated = await db
    .prepare(`
      UPDATE user_reward_inventory
      SET activated_at = ?, expires_at = ?
      WHERE id = ? AND platform_id = ? AND user_id = ? AND status = 'active' AND activated_at IS NULL
    `)
    .run(nowIso, expiresAt, params.itemId, params.platformId, params.userId);

  if (updated.changes === 0) {
    throw new DropError(409, 'BOOST_ALREADY_USED', 'This boost item could not be activated.');
  }

  const finalRow = (await db
    .prepare(`SELECT * FROM user_reward_inventory WHERE id = ? AND platform_id = ? LIMIT 1`)
    .get(params.itemId, params.platformId)) as Record<string, unknown>;

  return mapInventoryRow(finalRow);
}

export async function getUserDropsSummary(platformId: string, userId: string): Promise<UserDropsSummaryDto> {
  const now = new Date();
  const nowIso = now.toISOString();
  await expireOldBoostsForUser(platformId, userId, nowIso);

  const config = await getEffectiveSocialConfig(platformId);
  const dropsCfg = config.drops;
  const poolState = await getPoolState(platformId, dropsCfg.fundingPool, config);
  const pausedBelowFloor = dropsCfg.floorFallbackMode === 'pay_full_then_pause' && poolState.belowFloor;

  const dailyWindow = getCurrentWindowBounds('daily', config.cadences, now);
  const weeklyWindow = getCurrentWindowBounds('weekly', config.cadences, now);

  const dailyCountRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM drop_grants
      WHERE platform_id = ? AND user_id = ? AND status = 'opened'
        AND opened_at >= ? AND opened_at < ?
    `)
    .get(platformId, userId, dailyWindow.startIso, dailyWindow.endIso)) as { cnt: number } | undefined;
  const weeklyCountRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM drop_grants
      WHERE platform_id = ? AND user_id = ? AND status = 'opened'
        AND opened_at >= ? AND opened_at < ?
    `)
    .get(platformId, userId, weeklyWindow.startIso, weeklyWindow.endIso)) as { cnt: number } | undefined;

  const sealedRows = (await db
    .prepare(`
      SELECT * FROM drop_grants
      WHERE platform_id = ? AND user_id = ? AND status = 'sealed'
      ORDER BY created_at ASC
      LIMIT 50
    `)
    .all(platformId, userId)) as Array<Record<string, unknown>>;

  const openedRows = (await db
    .prepare(`
      SELECT * FROM drop_grants
      WHERE platform_id = ? AND user_id = ? AND status = 'opened'
      ORDER BY opened_at DESC
      LIMIT 20
    `)
    .all(platformId, userId)) as Array<Record<string, unknown>>;

  const invRows = (await db
    .prepare(`
      SELECT * FROM user_reward_inventory
      WHERE platform_id = ? AND user_id = ? AND status = 'active'
      ORDER BY created_at DESC
      LIMIT 50
    `)
    .all(platformId, userId)) as Array<Record<string, unknown>>;

  const inventory = invRows.map(mapInventoryRow);
  const activeBoostItem =
    inventory.find(
      (i) => i.itemType === 'boost_24h' && i.activatedAt !== null && i.expiresAt !== null && i.expiresAt > nowIso
    ) ?? null;

  return {
    enabled: dropsCfg.enabled,
    pausedBelowFloor,
    dailyOpened: Number(dailyCountRow?.cnt ?? 0),
    dailyCap: dropsCfg.maxDropsPerUserPerDay,
    weeklyOpened: Number(weeklyCountRow?.cnt ?? 0),
    weeklyCap: dropsCfg.maxDropsPerUserPerWeek,
    sealedChests: sealedRows.map(mapGrantRow),
    recentOpened: openedRows.map(mapGrantRow),
    inventory,
    activeBoostItem,
  };
}

export async function getAdminDropAuditSnapshot(platformId: string, limit = 50): Promise<{
  poolKey: 'perks' | 'reserve';
  poolBalanceP: number;
  poolFloorP: number;
  pausedBelowFloor: boolean;
  recentBreachCount: number;
  logs: DropAuditLogDto[];
}> {
  const config = await getEffectiveSocialConfig(platformId);
  const poolKey = config.drops.fundingPool;
  const poolState = await getPoolState(platformId, poolKey, config);
  const safeLimit = Math.max(10, Math.min(200, Math.floor(limit)));
  const weekAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();

  const breachRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM drop_audit_log
      WHERE platform_id = ? AND action = 'pool_floor_breached' AND created_at >= ?
    `)
    .get(platformId, weekAgoIso)) as { cnt: number } | undefined;

  const rows = (await db
    .prepare(`
      SELECT a.*, u.username
      FROM drop_audit_log a
      LEFT JOIN platform_users u ON u.platform_id = a.platform_id AND u.id = a.user_id
      WHERE a.platform_id = ?
      ORDER BY a.created_at DESC
      LIMIT ?
    `)
    .all(platformId, safeLimit)) as Array<Record<string, unknown>>;

  return {
    poolKey,
    poolBalanceP: poolState.balanceP,
    poolFloorP: poolState.floorP,
    pausedBelowFloor: config.drops.floorFallbackMode === 'pay_full_then_pause' && poolState.belowFloor,
    recentBreachCount: Number(breachRow?.cnt ?? 0),
    logs: rows.map((r) => ({
      id: String(r.id),
      grantId: String(r.grant_id),
      userId: String(r.user_id),
      username: r.username ? String(r.username) : null,
      tableKey: String(r.table_key),
      sourceType: String(r.source_type),
      action: String(r.action),
      rolledEntryKey: r.rolled_entry_key ? String(r.rolled_entry_key) : null,
      rewardType: r.reward_type ? String(r.reward_type) : null,
      requestedValue: r.requested_value !== null && r.requested_value !== undefined ? Number(r.requested_value) : null,
      awardedValue: r.awarded_value !== null && r.awarded_value !== undefined ? Number(r.awarded_value) : null,
      cappedReasons: safeJson<string[]>(r.capped_reasons_json, []),
      poolBalanceAfterP:
        r.pool_balance_after_p !== null && r.pool_balance_after_p !== undefined
          ? Number(r.pool_balance_after_p)
          : null,
      rngTicket: r.rng_ticket !== null && r.rng_ticket !== undefined ? Number(r.rng_ticket) : null,
      createdAt: String(r.created_at),
    })),
  };
}
