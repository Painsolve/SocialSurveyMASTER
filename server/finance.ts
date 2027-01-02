import crypto from 'node:crypto';
import { db } from './db.ts';
import { isDevSeedsEnabled } from './env.ts';
import type {
  FinanceCategory,
  FinanceEntryType,
  FinancePoolKey,
  FinancePoolsBalance,
  PlatformFinanceEntry,
  PlatformFinanceSummary,
  PoolThresholdRule,
  PoolThresholdState,
  PoolThresholdStatus,
  TreasuryHealthStatus,
  TreasuryWarningBasis,
} from './types.ts';

export const ALL_FINANCE_POOLS: FinancePoolKey[] = [
  'reserve',
  'users',
  'cashout',
  'arena_held',
  'third_party',
  'surveys',
  'booster',
  'perks',
  'arena',
  'referrals',
];

export const ALLOCATABLE_FINANCE_POOLS: FinancePoolKey[] = [
  'reserve',
  'surveys',
  'booster',
  'perks',
  'arena',
  'referrals',
  'third_party',
];

export const FINANCE_POOL_LABELS: Record<FinancePoolKey, string> = {
  reserve: 'Reserve',
  users: 'Users',
  cashout: 'Cashout',
  arena_held: 'Arena Held',
  third_party: '3P',
  surveys: 'Surveys',
  booster: 'Booster',
  perks: 'Perks',
  arena: 'Arena',
  referrals: 'Referrals',
};

const POOL_COLUMN_MAP: Record<FinancePoolKey, string> = {
  reserve: 'reserve_pool_p',
  users: 'users_pool_p',
  cashout: 'cashout_pool_p',
  arena_held: 'arena_held_pool_p',
  third_party: 'third_party_pool_p',
  surveys: 'surveys_pool_p',
  booster: 'booster_pool_p',
  perks: 'perks_pool_p',
  arena: 'arena_pool_p',
  referrals: 'referrals_pool_p',
};

export const ALLOWED_OPS_CATEGORIES: FinanceCategory[] = [
  'capital_deposit',
  'r_and_d',
  'wages',
  'infrastructure',
  'marketing',
  'reconciliation',
  'other',
];

export const ALLOWED_FILTER_ENTRY_TYPES: FinanceEntryType[] = [
  'third_party_revenue',
  'third_party_screenout',
  'third_party_reversal',
  'third_party_settlement',
  'internal_survey_payout',
  'internal_survey_screenout',
  'promo_survey_payout',
  'perk_payout',
  'level_reward_payout',
  'leaderboard_prize_payout',
  'drop_reward_payout',
  'friend_streak_payout',
  'friend_vault_payout',
  'community_survey_boost',
  'referral_payout',
  'arena_entry_hold',
  'arena_entry_refund',
  'arena_escrow_release',
  'arena_payout',
  'arena_rake',
  'payout_queued',
  'payout_refunded',
  'cashout_settled',
  'treasury_deposit',
  'treasury_ops_expense',
  'treasury_master_set',
  'pool_transfer',
  'user_liability_adjust',
];

export function isAllocatableFinancePool(value: unknown): value is FinancePoolKey {
  return typeof value === 'string' && (ALLOCATABLE_FINANCE_POOLS as string[]).includes(value);
}

export function isAnyFinancePool(value: unknown): value is FinancePoolKey {
  return typeof value === 'string' && (ALL_FINANCE_POOLS as string[]).includes(value);
}

export async function ensurePlatformTreasury(platformId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO platform_treasury (
      platform_id, master_balance_p, reserve_pool_p, pools_initialized,
      getting_low_threshold_p, low_threshold_p, pool_thresholds_json, warning_basis, updated_at
    )
    VALUES (?, 0, 0, 1, 0, 0, '{}', 'available_balance', ?)
    ON CONFLICT (platform_id) DO NOTHING
  `).run(platformId, now);

  const row = (await db
    .prepare(`SELECT master_balance_p, pools_initialized, getting_low_threshold_p, low_threshold_p, updated_by FROM platform_treasury WHERE platform_id = ?`)
    .get(platformId)) as
    | {
        master_balance_p: number;
        pools_initialized: number;
        getting_low_threshold_p: number;
        low_threshold_p: number;
        updated_by: string | null;
      }
    | undefined;

  if (
    row &&
    row.updated_by === null &&
    Number(row.getting_low_threshold_p) === 25000 &&
    Number(row.low_threshold_p) === 5000
  ) {
    await db.prepare(`
      UPDATE platform_treasury
      SET getting_low_threshold_p = 0, low_threshold_p = 0
      WHERE platform_id = ? AND updated_by IS NULL AND getting_low_threshold_p = 25000 AND low_threshold_p = 5000
    `).run(platformId);
  }

  if (row && Number(row.pools_initialized ?? 0) === 0) {
    const userBalRow = (await db
      .prepare(`SELECT COALESCE(SUM(balance), 0) AS total FROM platform_users WHERE platform_id = ?`)
      .get(platformId)) as { total: number };
    const pendingRow = (await db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS total FROM payout_requests WHERE platform_id = ? AND status IN ('pending', 'approved')`
      )
      .get(platformId)) as { total: number };

    const masterP = Number(row.master_balance_p ?? 0);
    const usersP = Number(userBalRow?.total ?? 0);
    const cashoutP = Number(pendingRow?.total ?? 0);
    const reserveP = masterP - usersP - cashoutP;

    await db.prepare(`
      UPDATE platform_treasury
      SET reserve_pool_p = ?,
          users_pool_p = ?,
          cashout_pool_p = ?,
          arena_held_pool_p = 0,
          third_party_pool_p = 0,
          surveys_pool_p = 0,
          booster_pool_p = 0,
          perks_pool_p = 0,
          arena_pool_p = 0,
          referrals_pool_p = 0,
          pools_initialized = 1,
          updated_at = ?
      WHERE platform_id = ? AND pools_initialized = 0
    `).run(reserveP, usersP, cashoutP, now, platformId);
  }
}

export async function ensureDevTreasuryPrefill(platformId: string): Promise<void> {
  await ensurePlatformTreasury(platformId);
  if (!isDevSeedsEnabled()) return;
  const idemKey = `dev_prefill_treasury_v1_${platformId}`;
  const alreadySeeded = await db
    .prepare(`SELECT 1 AS found FROM platform_financial_ledger WHERE platform_id = ? AND idempotency_key = ?`)
    .get(platformId, idemKey);
  if (alreadySeeded) return;

  await recordPlatformFinanceEvent({
    platformId,
    entryType: 'treasury_deposit',
    category: 'capital_deposit',
    masterDeltaP: 1_500_000,
    userDeltaP: 0,
    poolDeltas: {
      reserve: 1_000_000,
      arena: 200_000,
      surveys: 100_000,
      booster: 75_000,
      perks: 75_000,
      referrals: 50_000,
    },
    note: 'Dev Prefill: Initialized platform treasury pools (1,500,000 P)',
    idempotencyKey: idemKey,
    metadata: { devPrefill: true },
  });
}

export function parseStoredPoolThresholds(rawJson: unknown): Partial<Record<FinancePoolKey, PoolThresholdRule>> {
  let parsed: Record<string, unknown> = {};
  if (typeof rawJson === 'string' && rawJson.trim()) {
    try {
      parsed = JSON.parse(rawJson) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  } else if (rawJson && typeof rawJson === 'object') {
    parsed = rawJson as Record<string, unknown>;
  }

  const out: Partial<Record<FinancePoolKey, PoolThresholdRule>> = {};
  for (const pool of ALL_FINANCE_POOLS) {
    const rawRule = parsed[pool];
    if (rawRule && typeof rawRule === 'object') {
      const r = rawRule as Record<string, unknown>;
      const gettingLow = Math.trunc(Number(r.gettingLowThresholdP ?? 0));
      const low = Math.trunc(Number(r.lowThresholdP ?? 0));
      if (Number.isFinite(gettingLow) && Number.isFinite(low)) {
        out[pool] = {
          enabled: Boolean(r.enabled ?? true),
          gettingLowThresholdP: Math.max(gettingLow, low),
          lowThresholdP: low,
        };
      }
    }
  }
  return out;
}

export function evaluatePoolThresholdStatus(pool: FinancePoolKey, balanceP: number, rule?: PoolThresholdRule): PoolThresholdStatus {
  if (!rule || !rule.enabled) {
    return 'off';
  }
  if (rule.lowThresholdP >= 0 && balanceP <= 0) {
    return 'empty';
  }
  if (balanceP <= rule.lowThresholdP) {
    return 'low';
  }
  if (balanceP <= rule.gettingLowThresholdP) {
    return 'getting_low';
  }
  return 'healthy';
}

export function buildPoolThresholdStates(
  pools: FinancePoolsBalance,
  storedRules: Partial<Record<FinancePoolKey, PoolThresholdRule>>
): Record<FinancePoolKey, PoolThresholdState> {
  const result = {} as Record<FinancePoolKey, PoolThresholdState>;
  for (const pool of ALL_FINANCE_POOLS) {
    const balanceP = pools[pool] ?? 0;
    const rule = storedRules[pool] ?? {
      enabled: false,
      gettingLowThresholdP: 0,
      lowThresholdP: 0,
    };
    result[pool] = {
      pool,
      balanceP,
      enabled: rule.enabled,
      gettingLowThresholdP: rule.gettingLowThresholdP,
      lowThresholdP: rule.lowThresholdP,
      status: evaluatePoolThresholdStatus(pool, balanceP, rule),
    };
  }
  return result;
}

export function computeTreasuryHealth(params: {
  masterBalanceP: number;
  availableBalanceP: number;
  gettingLowThresholdP: number;
  lowThresholdP: number;
  warningBasis: TreasuryWarningBasis;
}): { healthStatus: TreasuryHealthStatus; monitoredBalanceP: number } {
  const monitoredBalanceP =
    params.warningBasis === 'master_balance' ? params.masterBalanceP : params.availableBalanceP;

  if (monitoredBalanceP <= 0) {
    return { healthStatus: 'empty', monitoredBalanceP };
  }
  if (monitoredBalanceP <= params.lowThresholdP) {
    return { healthStatus: 'low', monitoredBalanceP };
  }
  if (monitoredBalanceP <= params.gettingLowThresholdP) {
    return { healthStatus: 'getting_low', monitoredBalanceP };
  }
  return { healthStatus: 'healthy', monitoredBalanceP };
}

export interface RecordFinanceEventInput {
  platformId: string;
  entryType: FinanceEntryType;
  category: FinanceCategory;
  masterDeltaP?: number;
  userDeltaP?: number;
  platformEarnedP?: number;
  poolDeltas?: Partial<Record<FinancePoolKey, number>>;
  userId?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  note?: string;
  staffId?: string | null;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

function normalizePoolDeltas(
  input: RecordFinanceEventInput,
  masterDeltaP: number,
  userDeltaP: number
): Partial<Record<FinancePoolKey, number>> {
  const clean: Partial<Record<FinancePoolKey, number>> = {};

  if (input.poolDeltas) {
    for (const key of ALL_FINANCE_POOLS) {
      const val = input.poolDeltas[key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        const rounded = Math.trunc(val);
        if (rounded !== 0) {
          clean[key] = rounded;
        }
      }
    }
    return clean;
  }

  // Fallback mapping when caller omitted explicit poolDeltas
  switch (input.entryType) {
    case 'third_party_revenue':
    case 'third_party_screenout':
    case 'third_party_reversal':
      if (userDeltaP !== 0) {
        clean.third_party = -userDeltaP;
        clean.users = userDeltaP;
      }
      break;
    case 'third_party_settlement':
      if (masterDeltaP !== 0) {
        clean.reserve = masterDeltaP;
      }
      break;
    case 'internal_survey_payout':
    case 'internal_survey_screenout':
    case 'promo_survey_payout':
      if (userDeltaP !== 0) {
        clean.surveys = -userDeltaP;
        clean.users = userDeltaP;
      }
      break;
    case 'perk_payout':
    case 'level_reward_payout':
    case 'leaderboard_prize_payout':
    case 'drop_reward_payout':
    case 'friend_vault_payout':
      if (userDeltaP !== 0) {
        clean.perks = -userDeltaP;
        clean.users = userDeltaP;
      }
      break;
    case 'referral_payout':
    case 'friend_streak_payout':
      if (userDeltaP !== 0) {
        clean.referrals = -userDeltaP;
        clean.users = userDeltaP;
      }
      break;
    case 'arena_entry_hold':
      if (userDeltaP !== 0) {
        const amt = Math.abs(userDeltaP);
        clean.users = -amt;
        clean.arena_held = amt;
      }
      break;
    case 'arena_entry_refund':
      if (userDeltaP !== 0) {
        const amt = Math.abs(userDeltaP);
        clean.arena_held = -amt;
        clean.users = amt;
      }
      break;
    case 'arena_escrow_release':
    case 'arena_rake':
      break;
    case 'arena_payout':
      if (userDeltaP !== 0) {
        clean.arena = -userDeltaP;
        clean.users = userDeltaP;
      }
      break;
    case 'payout_queued':
      if (userDeltaP !== 0) {
        const amt = Math.abs(userDeltaP);
        clean.users = -amt;
        clean.cashout = amt;
      }
      break;
    case 'payout_refunded':
      if (userDeltaP !== 0) {
        const amt = Math.abs(userDeltaP);
        clean.cashout = -amt;
        clean.users = amt;
      }
      break;
    case 'cashout_settled':
      if (masterDeltaP !== 0) {
        clean.cashout = masterDeltaP;
      }
      break;
    case 'treasury_deposit':
    case 'treasury_ops_expense':
    case 'treasury_master_set':
      if (masterDeltaP !== 0) {
        clean.reserve = masterDeltaP;
      }
      break;
    case 'user_liability_adjust':
      if (userDeltaP !== 0) {
        clean.reserve = -userDeltaP;
        clean.users = userDeltaP;
      }
      break;
    case 'pool_transfer':
      break;
  }

  return clean;
}

export async function recordPlatformFinanceEvent(input: RecordFinanceEventInput): Promise<{
  duplicate: boolean;
  masterBalanceAfterP: number;
}> {
  await ensurePlatformTreasury(input.platformId);

  const existing = (await db
    .prepare(`SELECT id, master_balance_after_p FROM platform_financial_ledger WHERE platform_id = ? AND idempotency_key = ?`)
    .get(input.platformId, input.idempotencyKey)) as { id: string; master_balance_after_p: number } | undefined;

  if (existing) {
    return { duplicate: true, masterBalanceAfterP: Number(existing.master_balance_after_p ?? 0) };
  }

  const masterDeltaP = Math.trunc(input.masterDeltaP ?? 0);
  const userDeltaP = Math.trunc(input.userDeltaP ?? 0);
  const platformEarnedP = Math.max(0, Math.trunc(input.platformEarnedP ?? 0));
  const poolDeltas = normalizePoolDeltas(input, masterDeltaP, userDeltaP);

  // Enforce double-entry pool sum invariant: sum(poolDeltas) must equal masterDeltaP
  const poolSum = Object.values(poolDeltas).reduce((acc, v) => acc + (v ?? 0), 0);
  if (poolSum !== masterDeltaP) {
    throw new Error(`FINANCE_POOL_IMBALANCE: sum(poolDeltas)=${poolSum} !== masterDeltaP=${masterDeltaP}`);
  }

  const now = input.createdAt?.trim() || new Date().toISOString();

  return db.transaction(async () => {
    const insideExisting = (await db
      .prepare(`SELECT id, master_balance_after_p FROM platform_financial_ledger WHERE platform_id = ? AND idempotency_key = ?`)
      .get(input.platformId, input.idempotencyKey)) as { id: string; master_balance_after_p: number } | undefined;

    if (insideExisting) {
      return { duplicate: true, masterBalanceAfterP: Number(insideExisting.master_balance_after_p ?? 0) };
    }

    const row = (await db
      .prepare(`SELECT master_balance_p FROM platform_treasury WHERE platform_id = ?`)
      .get(input.platformId)) as { master_balance_p: number } | undefined;

    const currentMaster = Number(row?.master_balance_p ?? 0);
    const masterBalanceAfterP = currentMaster + masterDeltaP;

    let add3pPlatform = 0;
    let add3pUser = 0;
    let add3pSettled = 0;
    let addInternalSurvey = 0;
    let addBoosterSpent = 0;
    let addPerkLevelRef = 0;
    let addArenaSpent = 0;
    let addCashoutSettled = 0;
    let addOpsExpense = 0;
    let addCapitalDeposit = 0;

    switch (input.entryType) {
      case 'third_party_revenue':
      case 'third_party_screenout': {
        add3pPlatform = platformEarnedP;
        const from3pPool = Math.max(0, -(poolDeltas.third_party ?? 0));
        add3pUser = from3pPool > 0 ? from3pPool : Math.max(0, userDeltaP);
        addBoosterSpent = Math.max(0, -(poolDeltas.booster ?? 0));
        break;
      }
      case 'third_party_reversal': {
        add3pPlatform = platformEarnedP; // negative to reverse accrued platform share
        add3pUser = -Math.max(0, poolDeltas.third_party ?? 0); // reverse 3P pool draw
        addBoosterSpent = -Math.max(0, poolDeltas.booster ?? 0); // return boost bonus to booster pool
        break;
      }
      case 'third_party_settlement':
        add3pSettled = Math.max(0, masterDeltaP);
        break;
      case 'internal_survey_payout':
      case 'internal_survey_screenout':
      case 'promo_survey_payout': {
        const fromSurveyPool = Math.max(0, -(poolDeltas.surveys ?? 0));
        addInternalSurvey = fromSurveyPool > 0 ? fromSurveyPool : Math.max(0, userDeltaP);
        addBoosterSpent = Math.max(0, -(poolDeltas.booster ?? 0));
        break;
      }
      case 'perk_payout':
      case 'level_reward_payout':
      case 'leaderboard_prize_payout':
      case 'drop_reward_payout':
      case 'friend_streak_payout':
      case 'friend_vault_payout':
      case 'referral_payout':
        addPerkLevelRef = Math.max(0, userDeltaP);
        break;
      case 'arena_payout':
        addArenaSpent = Math.max(0, userDeltaP);
        break;
      case 'cashout_settled':
        addCashoutSettled = Math.max(0, Math.abs(masterDeltaP));
        break;
      case 'treasury_ops_expense':
        addOpsExpense = Math.max(0, Math.abs(masterDeltaP));
        break;
      case 'treasury_deposit':
        addCapitalDeposit = Math.max(0, masterDeltaP);
        break;
      case 'treasury_master_set':
        if (masterDeltaP > 0) {
          addCapitalDeposit = masterDeltaP;
        } else if (masterDeltaP < 0) {
          addOpsExpense = Math.abs(masterDeltaP);
        }
        break;
      case 'arena_entry_hold':
      case 'arena_entry_refund':
      case 'arena_escrow_release':
      case 'arena_rake':
      case 'payout_queued':
      case 'payout_refunded':
      case 'pool_transfer':
      case 'user_liability_adjust':
        break;
    }

    await db.prepare(`
      UPDATE platform_treasury
      SET master_balance_p = ?,
          reserve_pool_p = reserve_pool_p + ?,
          users_pool_p = users_pool_p + ?,
          cashout_pool_p = cashout_pool_p + ?,
          arena_held_pool_p = arena_held_pool_p + ?,
          third_party_pool_p = third_party_pool_p + ?,
          surveys_pool_p = surveys_pool_p + ?,
          booster_pool_p = booster_pool_p + ?,
          perks_pool_p = perks_pool_p + ?,
          arena_pool_p = arena_pool_p + ?,
          referrals_pool_p = referrals_pool_p + ?,
          total_3p_platform_p = total_3p_platform_p + ?,
          total_3p_user_p = total_3p_user_p + ?,
          total_3p_settled_p = total_3p_settled_p + ?,
          total_internal_survey_p = total_internal_survey_p + ?,
          total_booster_spent_p = total_booster_spent_p + ?,
          total_perk_level_ref_p = total_perk_level_ref_p + ?,
          total_arena_spent_p = total_arena_spent_p + ?,
          total_payout_settled_p = total_payout_settled_p + ?,
          total_ops_expense_p = total_ops_expense_p + ?,
          total_capital_deposited_p = total_capital_deposited_p + ?,
          updated_by = COALESCE(?, updated_by),
          updated_at = ?
      WHERE platform_id = ?
    `).run(
      masterBalanceAfterP,
      poolDeltas.reserve ?? 0,
      poolDeltas.users ?? 0,
      poolDeltas.cashout ?? 0,
      poolDeltas.arena_held ?? 0,
      poolDeltas.third_party ?? 0,
      poolDeltas.surveys ?? 0,
      poolDeltas.booster ?? 0,
      poolDeltas.perks ?? 0,
      poolDeltas.arena ?? 0,
      poolDeltas.referrals ?? 0,
      add3pPlatform,
      add3pUser,
      add3pSettled,
      addInternalSurvey,
      addBoosterSpent,
      addPerkLevelRef,
      addArenaSpent,
      addCashoutSettled,
      addOpsExpense,
      addCapitalDeposit,
      input.staffId ?? null,
      now,
      input.platformId
    );

    await db.prepare(`
      INSERT INTO platform_financial_ledger (
        id, platform_id, entry_type, category, master_delta_p, user_delta_p, platform_earned_p,
        master_balance_after_p, pool_deltas_json, user_id, reference_type, reference_id, note, staff_id,
        idempotency_key, metadata, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      input.platformId,
      input.entryType,
      input.category,
      masterDeltaP,
      userDeltaP,
      platformEarnedP,
      masterBalanceAfterP,
      JSON.stringify(poolDeltas),
      input.userId ?? null,
      input.referenceType ?? null,
      input.referenceId ?? null,
      (input.note ?? '').trim(),
      input.staffId ?? null,
      input.idempotencyKey,
      JSON.stringify(input.metadata ?? {}),
      now
    );

    return { duplicate: false, masterBalanceAfterP };
  });
}

export async function adjustMasterTreasuryBalance(params: {
  platformId: string;
  mode: 'delta' | 'set_master';
  amountP: number;
  pool?: FinancePoolKey;
  category: FinanceCategory;
  reason: string;
  staffId: string;
  idempotencyKey?: string;
}): Promise<{ masterBalanceAfterP: number; masterDeltaP: number; entryType: FinanceEntryType; pool: FinancePoolKey }> {
  await ensurePlatformTreasury(params.platformId);

  const targetPool: FinancePoolKey =
    params.mode === 'set_master'
      ? 'reserve'
      : isAllocatableFinancePool(params.pool)
        ? params.pool
        : 'reserve';

  const row = (await db
    .prepare(`SELECT master_balance_p FROM platform_treasury WHERE platform_id = ?`)
    .get(params.platformId)) as { master_balance_p: number };

  const currentMaster = Number(row?.master_balance_p ?? 0);
  const roundedAmountP = Math.trunc(params.amountP);

  let masterDeltaP = 0;
  let entryType: FinanceEntryType = 'treasury_master_set';

  if (params.mode === 'set_master') {
    masterDeltaP = roundedAmountP - currentMaster;
    entryType = 'treasury_master_set';
  } else {
    masterDeltaP = roundedAmountP;
    entryType = masterDeltaP >= 0 ? 'treasury_deposit' : 'treasury_ops_expense';
  }

  const idemKey =
    params.idempotencyKey && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim()
      : `treasury_manual_${crypto.randomUUID()}`;

  const poolDeltas: Partial<Record<FinancePoolKey, number>> = masterDeltaP !== 0 ? { [targetPool]: masterDeltaP } : {};

  const res = await recordPlatformFinanceEvent({
    platformId: params.platformId,
    entryType,
    category: params.category,
    masterDeltaP,
    userDeltaP: 0,
    platformEarnedP: 0,
    poolDeltas,
    referenceType: 'treasury_manual',
    referenceId: idemKey,
    note: params.reason.trim(),
    staffId: params.staffId,
    idempotencyKey: idemKey,
    metadata: {
      mode: params.mode,
      pool: targetPool,
      previousMasterBalanceP: currentMaster,
      requestedAmountP: roundedAmountP,
      category: params.category,
    },
  });

  return {
    masterBalanceAfterP: res.masterBalanceAfterP,
    masterDeltaP,
    entryType,
    pool: targetPool,
  };
}

export async function transferFinancePool(params: {
  platformId: string;
  fromPool: FinancePoolKey;
  toPool: FinancePoolKey;
  amountP: number;
  reason: string;
  staffId: string;
  idempotencyKey?: string;
}): Promise<{ masterBalanceAfterP: number; fromPool: FinancePoolKey; toPool: FinancePoolKey; amountP: number }> {
  await ensurePlatformTreasury(params.platformId);

  const amountP = Math.trunc(params.amountP);
  if (!isAllocatableFinancePool(params.fromPool) || !isAllocatableFinancePool(params.toPool)) {
    throw new Error('INVALID_POOL');
  }
  if (params.fromPool === params.toPool) {
    throw new Error('SAME_POOL');
  }
  if (amountP <= 0) {
    throw new Error('INVALID_AMOUNT');
  }

  const idemKey =
    params.idempotencyKey && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim()
      : `pool_xfer_${crypto.randomUUID()}`;

  const res = await recordPlatformFinanceEvent({
    platformId: params.platformId,
    entryType: 'pool_transfer',
    category: 'pool_transfer',
    masterDeltaP: 0,
    userDeltaP: 0,
    platformEarnedP: 0,
    poolDeltas: {
      [params.fromPool]: -amountP,
      [params.toPool]: amountP,
    },
    referenceType: 'pool_transfer',
    referenceId: idemKey,
    note: `${FINANCE_POOL_LABELS[params.fromPool]} → ${FINANCE_POOL_LABELS[params.toPool]}: ${params.reason.trim()}`,
    staffId: params.staffId,
    idempotencyKey: idemKey,
    metadata: {
      fromPool: params.fromPool,
      toPool: params.toPool,
      amountP,
      reason: params.reason.trim(),
    },
  });

  return {
    masterBalanceAfterP: res.masterBalanceAfterP,
    fromPool: params.fromPool,
    toPool: params.toPool,
    amountP,
  };
}

export async function recordThirdPartySettlement(params: {
  platformId: string;
  amountP: number;
  overflowPool?: FinancePoolKey;
  reason: string;
  staffId: string;
  idempotencyKey?: string;
}): Promise<{
  masterBalanceAfterP: number;
  repaid3pP: number;
  remainderP: number;
  overflowPool: FinancePoolKey;
}> {
  await ensurePlatformTreasury(params.platformId);

  const amountP = Math.trunc(params.amountP);
  if (amountP <= 0) {
    throw new Error('INVALID_AMOUNT');
  }

  const overflowPool: FinancePoolKey = isAllocatableFinancePool(params.overflowPool)
    ? params.overflowPool
    : 'reserve';

  const row = (await db
    .prepare(`SELECT third_party_pool_p FROM platform_treasury WHERE platform_id = ?`)
    .get(params.platformId)) as { third_party_pool_p: number } | undefined;

  const current3p = Number(row?.third_party_pool_p ?? 0);
  const borrowedDebt = current3p < 0 ? Math.abs(current3p) : 0;
  const repaid3pP = Math.min(amountP, borrowedDebt);
  const remainderP = amountP - repaid3pP;

  const poolDeltas: Partial<Record<FinancePoolKey, number>> = {};
  if (overflowPool === 'third_party') {
    poolDeltas.third_party = amountP;
  } else {
    if (repaid3pP > 0) poolDeltas.third_party = repaid3pP;
    if (remainderP > 0) poolDeltas[overflowPool] = remainderP;
  }

  const idemKey =
    params.idempotencyKey && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim()
      : `fin_3p_settle_${crypto.randomUUID()}`;

  const breakdownNote =
    overflowPool === 'third_party'
      ? `Kept +P${amountP} in 3P buffer`
      : repaid3pP > 0 && remainderP > 0
        ? `Repaid 3P +P${repaid3pP}, profit to ${FINANCE_POOL_LABELS[overflowPool]} +P${remainderP}`
        : repaid3pP > 0
          ? `Repaid 3P borrowed balance +P${repaid3pP}`
          : `Settled to ${FINANCE_POOL_LABELS[overflowPool]} +P${remainderP}`;

  const res = await recordPlatformFinanceEvent({
    platformId: params.platformId,
    entryType: 'third_party_settlement',
    category: 'third_party_settlement',
    masterDeltaP: amountP,
    userDeltaP: 0,
    platformEarnedP: 0,
    poolDeltas,
    referenceType: 'third_party_settlement',
    referenceId: idemKey,
    note: `${params.reason.trim()} (${breakdownNote})`,
    staffId: params.staffId,
    idempotencyKey: idemKey,
    metadata: {
      amountP,
      repaid3pP,
      remainderP,
      overflowPool,
      previous3pPoolP: current3p,
    },
  });

  return {
    masterBalanceAfterP: res.masterBalanceAfterP,
    repaid3pP,
    remainderP,
    overflowPool,
  };
}

export function computeArenaEntrySplit(entryFeeP: number, feeBps: number): {
  px: number;
  pa: number;
  pb: number;
} {
  const px = Math.max(0, Math.trunc(entryFeeP));
  const clampedBps = Math.max(0, Math.min(10000, Math.trunc(feeBps)));
  const pb = Math.floor((px * clampedBps) / 10000);
  const pa = px - pb;
  return { px, pa, pb };
}

export async function holdArenaWagerFinance(params: {
  platformId: string;
  matchId: string;
  userId: string;
  entryFeeP: number;
  feeBps: number;
  note?: string;
  staffId?: string | null;
  idempotencyKey?: string;
}): Promise<{ px: number; pa: number; pb: number; duplicate: boolean }> {
  const { px, pa, pb } = computeArenaEntrySplit(params.entryFeeP, params.feeBps);
  if (px <= 0) {
    throw new Error('INVALID_ARENA_ENTRY_AMOUNT');
  }
  const idemKey =
    params.idempotencyKey && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim()
      : `arena_hold_${params.matchId}_${params.userId}`;

  const res = await recordPlatformFinanceEvent({
    platformId: params.platformId,
    entryType: 'arena_entry_hold',
    category: 'arena',
    masterDeltaP: 0,
    userDeltaP: -px,
    platformEarnedP: 0,
    poolDeltas: {
      users: -px,
      arena_held: px,
    },
    userId: params.userId,
    referenceType: 'arena_match',
    referenceId: params.matchId,
    note: params.note?.trim() || `Arena entry fee held (Total Px=${px}: Prize Share Pa=${pa} + Platform Fee Pb=${pb})`,
    staffId: params.staffId ?? null,
    idempotencyKey: idemKey,
    metadata: {
      matchId: params.matchId,
      px,
      pa,
      pb,
      feeBps: params.feeBps,
    },
  });

  return { px, pa, pb, duplicate: res.duplicate };
}

export async function refundArenaWagerFinance(params: {
  platformId: string;
  matchId: string;
  userId: string;
  amountP: number;
  reason?: string;
  staffId?: string | null;
  idempotencyKey?: string;
}): Promise<{ duplicate: boolean; amountP: number }> {
  const amountP = Math.trunc(params.amountP);
  if (amountP <= 0) {
    throw new Error('INVALID_ARENA_REFUND_AMOUNT');
  }
  const idemKey =
    params.idempotencyKey && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim()
      : `arena_refund_${params.matchId}_${params.userId}`;

  const res = await recordPlatformFinanceEvent({
    platformId: params.platformId,
    entryType: 'arena_entry_refund',
    category: 'arena',
    masterDeltaP: 0,
    userDeltaP: amountP,
    platformEarnedP: 0,
    poolDeltas: {
      arena_held: -amountP,
      users: amountP,
    },
    userId: params.userId,
    referenceType: 'arena_match',
    referenceId: params.matchId,
    note: params.reason?.trim() || `Arena room ${params.matchId} entry fee refunded (+P${amountP})`,
    staffId: params.staffId ?? null,
    idempotencyKey: idemKey,
    metadata: {
      matchId: params.matchId,
      amountP,
    },
  });

  return { duplicate: res.duplicate, amountP };
}

export async function settleArenaMatchFinance(params: {
  platformId: string;
  matchId: string;
  totalHeldP: number; // e * Px
  payouts: Array<{ userId: string; amountP: number }>; // fixed guaranteed prizes paid BEFORE releasing held escrow
  rakeP: number; // Pz = e * Pb platform fee
  note?: string;
  staffId?: string | null;
}): Promise<{ releasedP: number; paidP: number; rakeP: number }> {
  await ensurePlatformTreasury(params.platformId);

  const totalHeldP = Math.trunc(params.totalHeldP);
  const rakeP = Math.max(0, Math.trunc(params.rakeP));
  const cleanPayouts = params.payouts
    .map((p) => ({ userId: p.userId, amountP: Math.trunc(p.amountP) }))
    .filter((p) => p.amountP > 0);
  const paidP = cleanPayouts.reduce((sum, p) => sum + p.amountP, 0);

  if (totalHeldP < 0) {
    throw new Error('INVALID_ARENA_HELD_AMOUNT');
  }

  let remainingPayoutNeedP = 0;
  for (let i = 0; i < cleanPayouts.length; i++) {
    const idemKey = `arena_win_${params.matchId}_${cleanPayouts[i].userId}_${i}`;
    const already = await db
      .prepare(`SELECT id FROM platform_financial_ledger WHERE platform_id = ? AND idempotency_key = ?`)
      .get(params.platformId, idemKey);
    if (!already) {
      remainingPayoutNeedP += cleanPayouts[i].amountP;
    }
  }

  const treasuryRow = (await db
    .prepare(`SELECT arena_pool_p, arena_held_pool_p FROM platform_treasury WHERE platform_id = ?`)
    .get(params.platformId)) as { arena_pool_p: number; arena_held_pool_p: number } | undefined;
  const currentArenaPoolP = Number(treasuryRow?.arena_pool_p ?? 0);
  const currentArenaHeldP = Number(treasuryRow?.arena_held_pool_p ?? 0);

  if (remainingPayoutNeedP > 0 && currentArenaPoolP < remainingPayoutNeedP) {
    throw new Error(
      `INSUFFICIENT_ARENA_POOL_LIQUIDITY: Guaranteed prize payout (P${remainingPayoutNeedP}) exceeds pre-funded Arena pool (P${currentArenaPoolP}).`
    );
  }

  const relAlready = await db
    .prepare(`SELECT id FROM platform_financial_ledger WHERE platform_id = ? AND idempotency_key = ?`)
    .get(params.platformId, `arena_rel_${params.matchId}`);
  if (totalHeldP > 0 && !relAlready && currentArenaHeldP < totalHeldP) {
    throw new Error(
      `INSUFFICIENT_ARENA_HELD_ESCROW: Cannot release P${totalHeldP} when Arena Held balance is P${currentArenaHeldP}.`
    );
  }

  const baseMs = Date.now();
  let seqOffsetMs = 0;
  const nextIso = () => new Date(baseMs + seqOffsetMs++).toISOString();

  // Step 1: Pay winner(s) guaranteed fixed prizes from pre-funded Arena -> Users FIRST
  for (let i = 0; i < cleanPayouts.length; i++) {
    const payout = cleanPayouts[i];
    await recordPlatformFinanceEvent({
      platformId: params.platformId,
      entryType: 'arena_payout',
      category: 'arena',
      masterDeltaP: 0,
      userDeltaP: payout.amountP,
      platformEarnedP: 0,
      poolDeltas: {
        arena: -payout.amountP,
        users: payout.amountP,
      },
      userId: payout.userId,
      referenceType: 'arena_match',
      referenceId: params.matchId,
      note: `Arena room ${params.matchId} guaranteed prize paid (+P${payout.amountP}) [Pre-release Step 1]`,
      staffId: params.staffId ?? null,
      idempotencyKey: `arena_win_${params.matchId}_${payout.userId}_${i}`,
      createdAt: nextIso(),
      metadata: {
        matchId: params.matchId,
        amountP: payout.amountP,
        auditStage: '1_guaranteed_prize_payout_from_arena',
      },
    });
  }

  // Step 2: Release held entry fees (Arena Held -> Arena) AFTER all prize payouts are recorded
  if (totalHeldP > 0) {
    await recordPlatformFinanceEvent({
      platformId: params.platformId,
      entryType: 'arena_escrow_release',
      category: 'arena',
      masterDeltaP: 0,
      userDeltaP: 0,
      platformEarnedP: 0,
      poolDeltas: {
        arena_held: -totalHeldP,
        arena: totalHeldP,
      },
      referenceType: 'arena_match',
      referenceId: params.matchId,
      note:
        params.note?.trim() ||
        `Arena room ${params.matchId} held escrow released to Arena (P${totalHeldP}) [Post-payout Step 2]`,
      staffId: params.staffId ?? null,
      idempotencyKey: `arena_rel_${params.matchId}`,
      createdAt: nextIso(),
      metadata: {
        matchId: params.matchId,
        totalHeldP,
        paidP,
        rakeP,
        auditStage: '2_escrow_release_after_payout',
      },
    });
  }

  // Step 3: Sweep platform fee Pz = e * Pb from Arena -> Reserve
  if (rakeP > 0) {
    await recordPlatformFinanceEvent({
      platformId: params.platformId,
      entryType: 'arena_rake',
      category: 'arena',
      masterDeltaP: 0,
      userDeltaP: 0,
      platformEarnedP: 0,
      poolDeltas: {
        arena: -rakeP,
        reserve: rakeP,
      },
      referenceType: 'arena_match',
      referenceId: params.matchId,
      note: `Arena room ${params.matchId} platform fee swept to Reserve (Pz=${rakeP}) [Final Step 3]`,
      staffId: params.staffId ?? null,
      idempotencyKey: `arena_rake_${params.matchId}`,
      createdAt: nextIso(),
      metadata: {
        matchId: params.matchId,
        rakeP,
        auditStage: '3_platform_fee_to_reserve',
      },
    });
  }

  return { releasedP: totalHeldP, paidP, rakeP };
}

export async function updateTreasuryThresholds(params: {
  platformId: string;
  gettingLowThresholdP: number;
  lowThresholdP: number;
  warningBasis: TreasuryWarningBasis;
  poolThresholds?: Partial<Record<FinancePoolKey, PoolThresholdRule | null>>;
  staffId: string;
}): Promise<void> {
  await ensurePlatformTreasury(params.platformId);
  const now = new Date().toISOString();

  if (params.poolThresholds !== undefined) {
    const existingRow = (await db
      .prepare(`SELECT pool_thresholds_json FROM platform_treasury WHERE platform_id = ?`)
      .get(params.platformId)) as { pool_thresholds_json?: string } | undefined;
    const merged = parseStoredPoolThresholds(existingRow?.pool_thresholds_json);

    for (const pool of ALL_FINANCE_POOLS) {
      if (!(pool in params.poolThresholds)) continue;
      const incoming = params.poolThresholds[pool];
      if (!incoming) {
        delete merged[pool];
      } else {
        const low = Math.trunc(Number(incoming.lowThresholdP ?? 0));
        const gettingLow = Math.trunc(Number(incoming.gettingLowThresholdP ?? 0));
        merged[pool] = {
          enabled: Boolean(incoming.enabled),
          gettingLowThresholdP: Math.max(gettingLow, low),
          lowThresholdP: low,
        };
      }
    }

    await db.prepare(`
      UPDATE platform_treasury
      SET getting_low_threshold_p = ?,
          low_threshold_p = ?,
          warning_basis = ?,
          pool_thresholds_json = ?,
          updated_by = ?,
          updated_at = ?
      WHERE platform_id = ?
    `).run(
      Math.trunc(params.gettingLowThresholdP),
      Math.trunc(params.lowThresholdP),
      params.warningBasis,
      JSON.stringify(merged),
      params.staffId,
      now,
      params.platformId
    );
    return;
  }

  await db.prepare(`
    UPDATE platform_treasury
    SET getting_low_threshold_p = ?,
        low_threshold_p = ?,
        warning_basis = ?,
        updated_by = ?,
        updated_at = ?
    WHERE platform_id = ?
  `).run(
    Math.trunc(params.gettingLowThresholdP),
    Math.trunc(params.lowThresholdP),
    params.warningBasis,
    params.staffId,
    now,
    params.platformId
  );
}

export async function upsertPoolWarningThreshold(params: {
  platformId: string;
  pool: FinancePoolKey;
  enabled: boolean;
  gettingLowThresholdP: number;
  lowThresholdP: number;
  staffId: string;
}): Promise<void> {
  await ensurePlatformTreasury(params.platformId);
  const row = (await db
    .prepare(`SELECT pool_thresholds_json FROM platform_treasury WHERE platform_id = ?`)
    .get(params.platformId)) as { pool_thresholds_json?: string } | undefined;

  const current = parseStoredPoolThresholds(row?.pool_thresholds_json);
  const low = Math.trunc(params.lowThresholdP);
  const gettingLow = Math.trunc(params.gettingLowThresholdP);

  current[params.pool] = {
    enabled: Boolean(params.enabled),
    gettingLowThresholdP: Math.max(gettingLow, low),
    lowThresholdP: low,
  };

  await db.prepare(`
    UPDATE platform_treasury
    SET pool_thresholds_json = ?,
        updated_by = ?,
        updated_at = ?
    WHERE platform_id = ?
  `).run(JSON.stringify(current), params.staffId, new Date().toISOString(), params.platformId);
}

export async function deletePoolWarningThreshold(params: {
  platformId: string;
  pool: FinancePoolKey;
  staffId: string;
}): Promise<void> {
  await ensurePlatformTreasury(params.platformId);
  const row = (await db
    .prepare(`SELECT pool_thresholds_json FROM platform_treasury WHERE platform_id = ?`)
    .get(params.platformId)) as { pool_thresholds_json?: string } | undefined;

  const current = parseStoredPoolThresholds(row?.pool_thresholds_json);
  delete current[params.pool];

  await db.prepare(`
    UPDATE platform_treasury
    SET pool_thresholds_json = ?,
        updated_by = ?,
        updated_at = ?
    WHERE platform_id = ?
  `).run(JSON.stringify(current), params.staffId, new Date().toISOString(), params.platformId);
}

export async function updateTreasuryRates(params: {
  platformId: string;
  pPerGbp: number;
  pPerEur: number;
  pPerUsd: number;
  staffId: string;
}): Promise<void> {
  await ensurePlatformTreasury(params.platformId);
  const roundRate = (v: number) => Math.round(v * 10000) / 10000;
  await db.prepare(`
    UPDATE platform_treasury
    SET p_per_gbp = ?,
        p_per_eur = ?,
        p_per_usd = ?,
        updated_by = ?,
        updated_at = ?
    WHERE platform_id = ?
  `).run(
    roundRate(params.pPerGbp),
    roundRate(params.pPerEur),
    roundRate(params.pPerUsd),
    params.staffId,
    new Date().toISOString(),
    params.platformId
  );
}

export async function listPlatformFinanceLedger(params: {
  platformId: string;
  entryType?: string;
  category?: string;
  pool?: string;
  limit?: number;
}): Promise<PlatformFinanceEntry[]> {
  const limit = Math.max(1, Math.min(250, Math.trunc(params.limit ?? 80)));
  const conditions = ['f.platform_id = ?'];
  const args: Array<string | number> = [params.platformId];

  if (params.entryType && params.entryType !== 'all') {
    conditions.push('f.entry_type = ?');
    args.push(params.entryType);
  }
  if (params.category && params.category !== 'all') {
    conditions.push('f.category = ?');
    args.push(params.category);
  }
  if (params.pool && params.pool !== 'all' && (ALL_FINANCE_POOLS as string[]).includes(params.pool)) {
    conditions.push(`f.pool_deltas_json LIKE ?`);
    args.push(`%"${params.pool}":%`);
  }

  const sql = `
    SELECT f.*, u.username AS user_username, s.display_name AS staff_name
    FROM platform_financial_ledger f
    LEFT JOIN platform_users u ON u.id = f.user_id AND u.platform_id = f.platform_id
    LEFT JOIN staff_users s ON s.id = f.staff_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY f.created_at DESC
    LIMIT ?
  `;
  args.push(limit);

  const rows = (await db.prepare(sql).all(...args)) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    let parsedMeta: Record<string, unknown> = {};
    let parsedPools: Partial<Record<FinancePoolKey, number>> = {};
    try {
      parsedMeta = JSON.parse(String(r.metadata ?? '{}')) as Record<string, unknown>;
    } catch {
      parsedMeta = {};
    }
    try {
      parsedPools = JSON.parse(String(r.pool_deltas_json ?? '{}')) as Partial<Record<FinancePoolKey, number>>;
    } catch {
      parsedPools = {};
    }
    return {
      id: String(r.id),
      platformId: String(r.platform_id),
      entryType: String(r.entry_type) as FinanceEntryType,
      category: String(r.category) as FinanceCategory,
      masterDeltaP: Number(r.master_delta_p ?? 0),
      userDeltaP: Number(r.user_delta_p ?? 0),
      platformEarnedP: Number(r.platform_earned_p ?? 0),
      masterBalanceAfterP: Number(r.master_balance_after_p ?? 0),
      poolDeltas: parsedPools,
      userId: r.user_id ? String(r.user_id) : null,
      username: r.user_username ? String(r.user_username) : null,
      referenceType: r.reference_type ? String(r.reference_type) : null,
      referenceId: r.reference_id ? String(r.reference_id) : null,
      note: String(r.note ?? ''),
      staffId: r.staff_id ? String(r.staff_id) : null,
      staffName: r.staff_name ? String(r.staff_name) : null,
      metadata: parsedMeta,
      createdAt: String(r.created_at),
    };
  });
}

export async function getPlatformFinanceSnapshot(
  platformId: string,
  filters?: { entryType?: string; category?: string; pool?: string; limit?: number }
): Promise<PlatformFinanceSummary> {
  await ensureDevTreasuryPrefill(platformId);

  const platformRow = (await db
    .prepare(`SELECT currency_symbol FROM platforms WHERE id = ?`)
    .get(platformId)) as { currency_symbol: string } | undefined;

  const treasury = (await db
    .prepare(`SELECT * FROM platform_treasury WHERE platform_id = ?`)
    .get(platformId)) as Record<string, unknown>;

  const userLiabilityRow = (await db
    .prepare(`SELECT COALESCE(SUM(balance), 0) AS total FROM platform_users WHERE platform_id = ?`)
    .get(platformId)) as { total: number };

  const pendingPayoutRow = (await db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM payout_requests WHERE platform_id = ? AND status IN ('pending', 'approved')`
    )
    .get(platformId)) as { total: number };

  const pools: FinancePoolsBalance = {
    reserve: Number(treasury[POOL_COLUMN_MAP.reserve] ?? 0),
    users: Number(treasury[POOL_COLUMN_MAP.users] ?? 0),
    cashout: Number(treasury[POOL_COLUMN_MAP.cashout] ?? 0),
    arena_held: Number(treasury[POOL_COLUMN_MAP.arena_held] ?? 0),
    third_party: Number(treasury[POOL_COLUMN_MAP.third_party] ?? 0),
    surveys: Number(treasury[POOL_COLUMN_MAP.surveys] ?? 0),
    booster: Number(treasury[POOL_COLUMN_MAP.booster] ?? 0),
    perks: Number(treasury[POOL_COLUMN_MAP.perks] ?? 0),
    arena: Number(treasury[POOL_COLUMN_MAP.arena] ?? 0),
    referrals: Number(treasury[POOL_COLUMN_MAP.referrals] ?? 0),
  };

  const masterBalanceP = Number(treasury.master_balance_p ?? 0);
  const totalUserBalanceLiabilityP = Number(userLiabilityRow?.total ?? 0);
  const pendingPayoutsLiabilityP = Number(pendingPayoutRow?.total ?? 0);
  const arenaHeldLiabilityP = pools.arena_held;
  const totalUserLiabilityP = totalUserBalanceLiabilityP + pendingPayoutsLiabilityP + arenaHeldLiabilityP;
  const availableBalanceP = masterBalanceP - totalUserLiabilityP;

  const total3pPlatformP = Number(treasury.total_3p_platform_p ?? 0);
  const total3pUserP = Number(treasury.total_3p_user_p ?? 0);
  const total3pSettledP = Number(treasury.total_3p_settled_p ?? 0);
  const pending3pReceivableP = Math.max(0, total3pPlatformP + total3pUserP - total3pSettledP);

  const storedPoolThresholds = parseStoredPoolThresholds(treasury.pool_thresholds_json);
  const poolThresholds = buildPoolThresholdStates(pools, storedPoolThresholds);

  const gettingLowThresholdP = Number(treasury.getting_low_threshold_p ?? 0);
  const lowThresholdP = Number(treasury.low_threshold_p ?? 0);
  const warningBasis = (
    treasury.warning_basis === 'master_balance' ? 'master_balance' : 'available_balance'
  ) as TreasuryWarningBasis;

  const { healthStatus, monitoredBalanceP } = computeTreasuryHealth({
    masterBalanceP,
    availableBalanceP,
    gettingLowThresholdP,
    lowThresholdP,
    warningBasis,
  });

  const recentEntries = await listPlatformFinanceLedger({
    platformId,
    entryType: filters?.entryType,
    category: filters?.category,
    pool: filters?.pool,
    limit: filters?.limit ?? 80,
  });

  const rawGbp = Number(treasury.p_per_gbp ?? 100);
  const rawEur = Number(treasury.p_per_eur ?? 100);
  const rawUsd = Number(treasury.p_per_usd ?? 100);

  return {
    platformId,
    currencySymbol: platformRow?.currency_symbol ?? 'P',
    pPerGbp: Number.isFinite(rawGbp) && rawGbp > 0 ? rawGbp : 100,
    pPerEur: Number.isFinite(rawEur) && rawEur > 0 ? rawEur : 100,
    pPerUsd: Number.isFinite(rawUsd) && rawUsd > 0 ? rawUsd : 100,
    masterBalanceP,
    pools,
    poolThresholds,
    pending3pReceivableP,
    totalUserBalanceLiabilityP,
    pendingPayoutsLiabilityP,
    arenaHeldLiabilityP,
    totalUserLiabilityP,
    availableBalanceP,
    monitoredBalanceP,
    warningBasis,
    gettingLowThresholdP,
    lowThresholdP,
    healthStatus,
    totals: {
      thirdPartyPlatformEarnedP: total3pPlatformP,
      thirdPartyUserCreditedP: total3pUserP,
      thirdPartySettledP: total3pSettledP,
      internalSurveySpentP: Number(treasury.total_internal_survey_p ?? 0),
      boosterSpentP: Number(treasury.total_booster_spent_p ?? 0),
      perkLevelReferralSpentP: Number(treasury.total_perk_level_ref_p ?? 0),
      arenaSpentP: Number(treasury.total_arena_spent_p ?? 0),
      cashoutSettledP: Number(treasury.total_payout_settled_p ?? 0),
      opsExpensesP: Number(treasury.total_ops_expense_p ?? 0),
      capitalDepositedP: Number(treasury.total_capital_deposited_p ?? 0),
    },
    updatedBy: treasury.updated_by ? String(treasury.updated_by) : null,
    updatedAt: String(treasury.updated_at),
    recentEntries,
  };
}
