import crypto from 'node:crypto';
import { db } from './db.ts';
import { isDevSeedsEnabled } from './env.ts';
import {
  computeLevelStateForXp,
  getPendingAutoGrantRewards,
  recordLevelRewardClaim,
} from './levels.ts';
import { ensureDevTreasuryPrefill, recordPlatformFinanceEvent } from './finance.ts';

export type LedgerTxType =
  | 'survey_credit'
  | 'survey_reversal'
  | 'perk_credit'
  | 'level_reward'
  | 'referral_bonus'
  | 'payout_hold'
  | 'payout_refund'
  | 'arena_wager'
  | 'arena_win'
  | 'arena_entry'
  | 'arena_refund'
  | 'arena_prize'
  | 'leaderboard_prize'
  | 'drop_reward'
  | 'friend_streak_bonus'
  | 'friend_vault_bonus'
  | 'community_survey_boost'
  | 'admin_adjust';

export interface LedgerMutationInput {
  platformId: string;
  userId: string;
  txType: LedgerTxType;
  amount: number; // positive for credit, negative for debit
  xpDelta?: number;
  referenceType?: string;
  referenceId?: string;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
  skipLevelAutoGrant?: boolean;
}

export interface LedgerMutationResult {
  id: string;
  duplicate: boolean;
  balanceAfter: number;
  xpAfter: number;
  levelAfter: number;
}

export async function processAutoGrantedLevelRewards(platformId: string, userId: string): Promise<{
  grantedCount: number;
  balanceAfter?: number;
  xpAfter?: number;
  levelAfter?: number;
}> {
  let grantedCount = 0;
  let lastSnapshot: { balance: number; xp: number; level: number } | undefined;

  for (let pass = 0; pass < 5; pass += 1) {
    const userRow = (await db
      .prepare(`SELECT balance, xp, level FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { balance: number; xp: number; level: number } | undefined;

    if (!userRow) break;
    lastSnapshot = userRow;

    const pending = await getPendingAutoGrantRewards(platformId, userId, userRow.level);
    if (pending.length === 0) break;

    let awardedXpThisPass = false;
    for (const item of pending) {
      const inserted = await recordLevelRewardClaim({
        platformId,
        userId,
        levelNumber: item.levelNumber,
        rewardId: item.reward.id,
        grantMode: 'auto_grant',
      });
      if (!inserted) continue;

      if (item.reward.type === 'drop') {
        const chestCount = Math.max(1, Math.min(5, Math.floor(item.reward.amount || 1)));
        const { grantDropChest } = await import('./drops.ts');
        for (let c = 0; c < chestCount; c += 1) {
          await grantDropChest({
            platformId,
            userId,
            sourceType: 'level_reward',
            sourceRefId: `L${item.levelNumber}_${item.reward.id}`,
            tableKey: item.reward.dropTableKey || 'default',
            idempotencyKey: `lvl_drop_${platformId}_${userId}_L${item.levelNumber}_${item.reward.id}_${c + 1}`,
            note: `Level ${item.levelNumber} reward: ${item.resolvedTitle}`,
          });
        }
        grantedCount += 1;
        continue;
      }

      if (item.reward.type === 'badge' && item.reward.badgeKey) {
        const { awardUserBadge } = await import('./publicProfiles.ts');
        await awardUserBadge({
          platformId,
          userId,
          badgeKey: item.reward.badgeKey,
          sourceTypeFallback: 'level',
          metadata: { levelNumber: item.levelNumber, rewardId: item.reward.id },
        });
        grantedCount += 1;
        continue;
      }

      if (item.creditAmount > 0 || item.creditXp > 0) {
        const res = await executeAtomicLedgerMutation({
          platformId,
          userId,
          txType: 'level_reward',
          amount: item.creditAmount,
          xpDelta: item.creditXp,
          referenceType: 'level_reward',
          referenceId: `L${item.levelNumber}_${item.reward.id}`,
          idempotencyKey: `lvl_reward_${userId}_L${item.levelNumber}_${item.reward.id}`,
          metadata: {
            level: item.levelNumber,
            rewardId: item.reward.id,
            title: item.resolvedTitle,
            grantMode: 'auto_grant',
          },
          skipLevelAutoGrant: true,
        });
        lastSnapshot = { balance: res.balanceAfter, xp: res.xpAfter, level: res.levelAfter };
        if (item.creditXp > 0) awardedXpThisPass = true;
        if (!res.duplicate && item.creditAmount > 0) {
          await recordPlatformFinanceEvent({
            platformId,
            entryType: 'level_reward_payout',
            category: 'level_reward',
            masterDeltaP: 0,
            userDeltaP: item.creditAmount,
            poolDeltas: { perks: -item.creditAmount, users: item.creditAmount },
            userId,
            referenceType: 'level_reward',
            referenceId: `L${item.levelNumber}_${item.reward.id}`,
            note: `Auto milestone reward: Level ${item.levelNumber} (${item.resolvedTitle}) — Perks -P${item.creditAmount} → Users +P${item.creditAmount}`,
            idempotencyKey: `fin_lvl_${userId}_L${item.levelNumber}_${item.reward.id}`,
            metadata: {
              level: item.levelNumber,
              rewardId: item.reward.id,
              title: item.resolvedTitle,
              grantMode: 'auto_grant',
            },
          });
        }
      }
      grantedCount += 1;
    }

    if (!awardedXpThisPass) break;
  }

  return {
    grantedCount,
    balanceAfter: lastSnapshot?.balance,
    xpAfter: lastSnapshot?.xp,
    levelAfter: lastSnapshot?.level,
  };
}

export async function executeAtomicLedgerMutation(input: LedgerMutationInput): Promise<LedgerMutationResult> {
  const existing = (await db
    .prepare(`SELECT id, balance_after FROM ledger_transactions WHERE platform_id = ? AND idempotency_key = ?`)
    .get(input.platformId, input.idempotencyKey)) as { id: string; balance_after: number } | undefined;

  if (existing) {
    const userRow = (await db
      .prepare(`SELECT balance, xp, level FROM platform_users WHERE id = ? AND platform_id = ?`)
      .get(input.userId, input.platformId)) as { balance: number; xp: number; level: number } | undefined;
    return {
      id: existing.id,
      duplicate: true,
      balanceAfter: userRow?.balance ?? existing.balance_after,
      xpAfter: userRow?.xp ?? 0,
      levelAfter: userRow?.level ?? 1,
    };
  }

  let actualXpDelta = 0;

  const committedResult = await db.transaction(async (): Promise<LedgerMutationResult> => {
    // Re-check inside transaction lock
    const insideExisting = (await db
      .prepare(`SELECT id, balance_after FROM ledger_transactions WHERE platform_id = ? AND idempotency_key = ?`)
      .get(input.platformId, input.idempotencyKey)) as { id: string; balance_after: number } | undefined;

    if (insideExisting) {
      const userRow = (await db
        .prepare(`SELECT balance, xp, level FROM platform_users WHERE id = ? AND platform_id = ?`)
        .get(input.userId, input.platformId)) as { balance: number; xp: number; level: number };
      return {
        id: insideExisting.id,
        duplicate: true,
        balanceAfter: userRow.balance,
        xpAfter: userRow.xp,
        levelAfter: userRow.level,
      };
    }

    const user = (await db
      .prepare(`SELECT balance, xp FROM platform_users WHERE id = ? AND platform_id = ?`)
      .get(input.userId, input.platformId)) as { balance: number; xp: number } | undefined;

    if (!user) {
      throw new Error('USER_NOT_FOUND');
    }

    const newBalance = Number(user.balance) + Math.trunc(input.amount);
    if (newBalance < 0) {
      throw new Error('INSUFFICIENT_BALANCE');
    }

    const xpDelta = Math.trunc(input.xpDelta ?? 0);
    actualXpDelta = xpDelta;
    const newXp = Math.max(0, Number(user.xp) + xpDelta);
    const newLevel = (await computeLevelStateForXp(input.platformId, newXp)).level;
    const txId = crypto.randomUUID();
    const now = new Date().toISOString();

    await db
      .prepare(`UPDATE platform_users SET balance = ?, xp = ?, level = ? WHERE id = ? AND platform_id = ?`)
      .run(newBalance, newXp, newLevel, input.userId, input.platformId);

    await db
      .prepare(`
        INSERT INTO ledger_transactions (
          id, platform_id, user_id, tx_type, amount, xp_delta, balance_after,
          reference_type, reference_id, idempotency_key, metadata, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        txId,
        input.platformId,
        input.userId,
        input.txType,
        Math.trunc(input.amount),
        xpDelta,
        newBalance,
        input.referenceType ?? null,
        input.referenceId ?? null,
        input.idempotencyKey,
        JSON.stringify(input.metadata ?? {}),
        now
      );

    return {
      id: txId,
      duplicate: false,
      balanceAfter: newBalance,
      xpAfter: newXp,
      levelAfter: newLevel,
    };
  });

  if (!committedResult.duplicate && !input.skipLevelAutoGrant && actualXpDelta > 0) {
    const autoRes = await processAutoGrantedLevelRewards(input.platformId, input.userId);
    if (autoRes.grantedCount > 0) {
      return {
        ...committedResult,
        balanceAfter: autoRes.balanceAfter ?? committedResult.balanceAfter,
        xpAfter: autoRes.xpAfter ?? committedResult.xpAfter,
        levelAfter: autoRes.levelAfter ?? committedResult.levelAfter,
      };
    }
  }

  return committedResult;
}

export const DEV_STARTER_BALANCE_P = 1000;

export async function grantDevStarterBalance(platformId: string, userId: string): Promise<void> {
  if (!isDevSeedsEnabled()) return;
  await ensureDevTreasuryPrefill(platformId);
  const idemKey = `dev_starter_1000p_v1_${userId}`;

  const txRes = await executeAtomicLedgerMutation({
    platformId,
    userId,
    txType: 'admin_adjust',
    amount: DEV_STARTER_BALANCE_P,
    xpDelta: 0,
    referenceType: 'dev_starter_grant',
    referenceId: platformId,
    idempotencyKey: idemKey,
    metadata: {
      reason: `Starter test balance (${DEV_STARTER_BALANCE_P} P)`,
      pool: 'reserve',
    },
    skipLevelAutoGrant: true,
  });

  if (!txRes.duplicate) {
    await recordPlatformFinanceEvent({
      platformId,
      entryType: 'user_liability_adjust',
      category: 'capital_deposit',
      masterDeltaP: 0,
      userDeltaP: DEV_STARTER_BALANCE_P,
      poolDeltas: {
        reserve: -DEV_STARTER_BALANCE_P,
        users: DEV_STARTER_BALANCE_P,
      },
      userId,
      referenceType: 'dev_starter_grant',
      referenceId: txRes.id,
      note: `Starter test balance granted (+${DEV_STARTER_BALANCE_P} P — Reserve -P${DEV_STARTER_BALANCE_P} → Users +P${DEV_STARTER_BALANCE_P})`,
      idempotencyKey: `fin_${idemKey}`,
      metadata: { starterGrant: true },
    });
  }
}

export async function applyDevSeedPrefillsOnStartup(): Promise<void> {
  if (!isDevSeedsEnabled()) return;
  const platforms = (await db.prepare(`SELECT id FROM platforms`).all()) as Array<{ id: string }>;
  for (const p of platforms) {
    await ensureDevTreasuryPrefill(p.id);
  }
}

