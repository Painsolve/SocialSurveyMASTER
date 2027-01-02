import crypto from 'node:crypto';
import { db } from './db.ts';
import { emitActivityFeedEvent } from './activityFeed.ts';
import { grantDropChest } from './drops.ts';
import { recordPlatformFinanceEvent } from './finance.ts';
import {
  evaluateFriendPairClean,
  evaluateUserCleanInCluster,
  SocialGraphError,
  sortPair,
} from './friends.ts';
import { getPairWeeklyBonusUsedP } from './friendStreaks.ts';
import { executeAtomicLedgerMutation } from './ledger.ts';
import { awardUserBadge } from './publicProfiles.ts';
import { addFraudSignal, recomputeUserRiskProfile } from './fraud.ts';
import { checkTextAgainstBlocklist } from './moderation.ts';
import {
  computeAdditiveBoostWithCeiling,
  computeCappedSocialBonusP,
  containsExternalUrl,
  evaluateSocialRewardEligibility,
  getCurrentWindowBounds,
  getEffectiveSocialConfig,
  getNetCleanWindowMetrics,
} from './socialGuardrails.ts';
import type { SocialEconomyConfig } from './types.ts';

function getPreviousFriendVaultWindow(config: SocialEconomyConfig, now: Date) {
  const current = getCurrentWindowBounds('friend_vault', config.cadences, now);
  const justBefore = new Date(new Date(current.startIso).getTime() - 1000);
  return getCurrentWindowBounds('friend_vault', config.cadences, justBefore);
}

async function grantVaultTimedBoost(params: {
  platformId: string;
  userId: string;
  pctRequested: number;
  durationHours: number;
  sourceRefId: string;
  config: SocialEconomyConfig;
}): Promise<{ boostPctApplied: number }> {
  if (params.pctRequested <= 0) return { boostPctApplied: 0 };

  const activeBoosts = (await db
    .prepare(`
      SELECT COALESCE(SUM(value_num), 0) AS total_pct
      FROM user_reward_inventory
      WHERE platform_id = ? AND user_id = ? AND item_type = 'boost_24h'
        AND status = 'active' AND expires_at IS NOT NULL AND expires_at > ?
    `)
    .get(params.platformId, params.userId, new Date().toISOString())) as { total_pct: number } | undefined;

  const currentBoostPct = Math.max(0, Number(activeBoosts?.total_pct ?? 0));
  const clamped = computeAdditiveBoostWithCeiling({
    basePct: currentBoostPct,
    extraPcts: [params.pctRequested],
    maxTotalBoostPct: params.config.ceilings.maxTotalBoostPct,
  });
  const allowedExtra = Math.max(0, clamped.effectivePct - currentBoostPct);
  if (allowedExtra <= 0) return { boostPctApplied: 0 };

  const now = new Date();
  const expiresAt = new Date(now.getTime() + Math.max(1, params.durationHours) * 3600_000).toISOString();
  const id = `uri_fv_${crypto.randomBytes(8).toString('hex')}`;
  await db
    .prepare(`
      INSERT INTO user_reward_inventory (
        id, platform_id, user_id, item_type, label, value_num, quantity, remaining_uses,
        status, source_grant_id, metadata_json, activated_at, expires_at, created_at
      ) VALUES (?, ?, ?, 'boost_24h', ?, ?, 1, 1, 'active', ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      params.platformId,
      params.userId,
      `+${allowedExtra}% Friend Vault Boost`,
      allowedExtra,
      params.sourceRefId,
      JSON.stringify({ source: 'friend_vault', durationHours: params.durationHours }),
      now.toISOString(),
      expiresAt,
      now.toISOString()
    );

  return { boostPctApplied: allowedExtra };
}

async function getUserVaultCounts(platformId: string, userId: string): Promise<{
  activeVaultsCount: number;
  ownedVaultsCount: number;
}> {
  const activeRow = (await db
    .prepare(`
      SELECT COUNT(DISTINCT v.id) AS cnt
      FROM friend_vaults v
      INNER JOIN friend_vault_members m
        ON m.vault_id = v.id AND m.platform_id = v.platform_id
      WHERE v.platform_id = ? AND v.status = 'active'
        AND m.user_id = ? AND m.status = 'active'
    `)
    .get(platformId, userId)) as { cnt: number } | undefined;

  const ownedRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM friend_vaults
      WHERE platform_id = ? AND owner_user_id = ? AND status = 'active'
    `)
    .get(platformId, userId)) as { cnt: number } | undefined;

  return {
    activeVaultsCount: Number(activeRow?.cnt ?? 0),
    ownedVaultsCount: Number(ownedRow?.cnt ?? 0),
  };
}

async function assertSharedVaultLimitForCandidate(params: {
  platformId: string;
  vaultId: string;
  candidateUserId: string;
  candidateIsSelf: boolean;
  config: SocialEconomyConfig;
}): Promise<void> {
  if (params.config.friendVaults.allowMultipleVaultsTogether) return;
  const maxShared = Math.max(1, params.config.friendVaults.maxSharedVaultsPerPair || 1);

  const currentMembers = (await db
    .prepare(`
      SELECT m.user_id, u.username
      FROM friend_vault_members m
      INNER JOIN platform_users u ON u.platform_id = m.platform_id AND u.id = m.user_id
      WHERE m.platform_id = ? AND m.vault_id = ? AND m.status = 'active' AND m.user_id != ?
    `)
    .all(params.platformId, params.vaultId, params.candidateUserId)) as Array<{
    user_id: string;
    username: string;
  }>;

  if (currentMembers.length === 0) return;

  let candidateName = '';
  if (!params.candidateIsSelf) {
    const uRow = (await db
      .prepare(`SELECT username FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
      .get(params.platformId, params.candidateUserId)) as { username: string } | undefined;
    candidateName = uRow?.username ? `@${uRow.username}` : 'This friend';
  }

  for (const m of currentMembers) {
    const sharedRow = (await db
      .prepare(`
        SELECT COUNT(DISTINCT v.id) AS cnt
        FROM friend_vaults v
        INNER JOIN friend_vault_members ma
          ON ma.vault_id = v.id AND ma.platform_id = v.platform_id
          AND ma.user_id = ? AND ma.status = 'active'
        INNER JOIN friend_vault_members mb
          ON mb.vault_id = v.id AND mb.platform_id = v.platform_id
          AND mb.user_id = ? AND mb.status = 'active'
        WHERE v.platform_id = ? AND v.status = 'active' AND v.id != ?
      `)
      .get(params.candidateUserId, m.user_id, params.platformId, params.vaultId)) as { cnt: number } | undefined;

    const sharedCount = Number(sharedRow?.cnt ?? 0);
    if (sharedCount >= maxShared) {
      const msg = params.candidateIsSelf
        ? `You already share ${sharedCount} active vault${sharedCount === 1 ? '' : 's'} with @${m.username} (max ${maxShared} together).`
        : `${candidateName} already shares ${sharedCount} active vault${sharedCount === 1 ? '' : 's'} with @${m.username} (max ${maxShared} together).`;
      throw new SocialGraphError(409, 'SHARED_VAULT_LIMIT_REACHED', msg);
    }
  }
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const lazyVaultAutoSettleLastAttempt = new Map<string, number>();

export async function listFriendVaultsForUser(
  platformId: string,
  userId: string,
  now: Date = new Date()
) {
  const config = await getEffectiveSocialConfig(platformId);
  const win = getCurrentWindowBounds('friend_vault', config.cadences, now);
  const settlementDayLabel =
    WEEKDAY_NAMES[Math.max(0, Math.min(6, Math.round(config.cadences.friendVaultSettlementDayOfWeek)))] ?? 'Sunday';
  const windowDto = {
    startIso: win.startIso,
    endIso: win.endIso,
    nextResetIso: win.nextResetIso,
    timezone: win.timezone,
    settlementDayLabel,
  };

  if (config.friendVaults.enabled && config.friendVaults.autoSettle) {
    const prevWin = getPreviousFriendVaultWindow(config, now);
    const throttleKey = `${platformId}:${prevWin.startIso}`;
    const lastAttempt = lazyVaultAutoSettleLastAttempt.get(throttleKey) ?? 0;
    if (now.getTime() - lastAttempt >= 60_000) {
      lazyVaultAutoSettleLastAttempt.set(throttleKey, now.getTime());
      try {
        await settleFriendVaultsForWindow({
          platformId,
          windowStartIso: prevWin.startIso,
          windowEndIso: prevWin.endIso,
          settledBy: 'auto',
          now,
        });
      } catch (err) {
        console.warn('[friend-vaults] lazy auto-settle failed:', err instanceof Error ? err.message : err);
      }
    }
  }

  const counts = await getUserVaultCounts(platformId, userId);
  const limits = {
    minMembers: config.friendVaults.minMembers,
    maxMembers: config.friendVaults.maxMembers,
    maxActiveVaultsPerOwner: config.friendVaults.maxActiveVaultsPerOwner,
    maxTotalVaultMemberships: config.friendVaults.maxTotalVaultMemberships,
    allowMultipleVaultsTogether: config.friendVaults.allowMultipleVaultsTogether,
    maxSharedVaultsPerPair: config.friendVaults.maxSharedVaultsPerPair,
    activeVaultsCount: counts.activeVaultsCount,
    ownedVaultsCount: counts.ownedVaultsCount,
  };

  if (!config.friendVaults.enabled) {
    return {
      enabled: false,
      window: windowDto,
      limits,
      vaults: [],
      pendingInvites: [],
    };
  }

  const vaultRows = (await db
    .prepare(`
      SELECT DISTINCT v.id, v.name, v.owner_user_id, v.status, v.current_streak_weeks, v.max_members, m.status AS my_status, v.updated_at
      FROM friend_vaults v
      INNER JOIN friend_vault_members m
        ON m.vault_id = v.id AND m.platform_id = v.platform_id AND m.user_id = ?
      WHERE v.platform_id = ? AND v.status = 'active' AND m.status IN ('active', 'invited')
      ORDER BY v.updated_at DESC
    `)
    .all(userId, platformId)) as Array<{
    id: string;
    name: string;
    owner_user_id: string;
    status: 'active' | 'archived';
    current_streak_weeks: number;
    max_members: number;
    my_status: 'active' | 'invited';
    updated_at: string;
  }>;

  if (vaultRows.length === 0) {
    return {
      enabled: true,
      window: windowDto,
      limits,
      vaults: [],
      pendingInvites: [],
    };
  }

  const metrics = await getNetCleanWindowMetrics({
    platformId,
    startIso: win.startIso,
    endIso: win.endIso,
    configOverride: config,
  });
  const metricByUser = new Map<string, number>(
    metrics.map((m) => [m.userId, Math.max(0, m.netSurveysCompleted)])
  );

  const vaults: any[] = [];
  const pendingInvites: any[] = [];

  for (const v of vaultRows) {
    const memberRows = (await db
      .prepare(`
        SELECT m.user_id, m.role, m.status, m.joined_at,
               u.username, u.display_name, u.level, COALESCE(u.public_profile_enabled, 1) AS pub
        FROM friend_vault_members m
        INNER JOIN platform_users u ON u.platform_id = m.platform_id AND u.id = m.user_id
        WHERE m.platform_id = ? AND m.vault_id = ? AND m.status IN ('active', 'invited')
        ORDER BY CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END, m.updated_at ASC
      `)
      .all(platformId, v.id)) as Array<{
      user_id: string;
      role: 'owner' | 'member';
      status: 'active' | 'invited';
      joined_at: string | null;
      username: string;
      display_name: string;
      level: number;
      pub: number;
    }>;

    const activeMembers = memberRows.filter((m) => m.status === 'active');
    const cleanMap = new Map<string, boolean>();
    let anyUnclean = false;
    for (const m of activeMembers) {
      const c = await evaluateUserCleanInCluster(platformId, m.user_id, config);
      cleanMap.set(m.user_id, c.clean);
      if (!c.clean) anyUnclean = true;
    }

    // Check internal pairwise overlap across vault members
    if (activeMembers.length >= 2) {
      for (let i = 0; i < activeMembers.length; i++) {
        for (let j = i + 1; j < activeMembers.length; j++) {
          const pc = await evaluateFriendPairClean(
            platformId,
            activeMembers[i].user_id,
            activeMembers[j].user_id,
            config
          );
          if (!pc.clean) {
            anyUnclean = true;
            cleanMap.set(activeMembers[i].user_id, false);
            cleanMap.set(activeMembers[j].user_id, false);
          }
        }
      }
    }

    const target = config.friendVaults.minSurveysPerMemberPerWeek;
    const completedMembersCount = activeMembers.filter(
      (m) => (metricByUser.get(m.user_id) ?? 0) >= target
    ).length;

    const extraMembers = Math.max(0, activeMembers.length - config.friendVaults.minMembers);
    const projectedBonusPerMemberP =
      config.friendVaults.baseVaultBonusP + extraMembers * config.friendVaults.perExtraMemberBonusP;

    let vaultStatus: 'ready' | 'in_progress' | 'needs_members' | 'paused_eligibility' = 'in_progress';
    if (activeMembers.length < config.friendVaults.minMembers) {
      vaultStatus = 'needs_members';
    } else if (config.friendVaults.requireAllMembersClean && anyUnclean) {
      vaultStatus = 'paused_eligibility';
    } else if (completedMembersCount === activeMembers.length) {
      vaultStatus = 'ready';
    }

    const view = {
      id: v.id,
      name: v.name,
      ownerUserId: v.owner_user_id,
      isOwner: v.owner_user_id === userId,
      status: v.status,
      currentStreakWeeks: Number(v.current_streak_weeks ?? 0),
      minMembers: config.friendVaults.minMembers,
      maxMembers: config.friendVaults.maxMembers,
      targetSurveysPerMember: target,
      activeCount: activeMembers.length,
      completedMembersCount,
      projectedBonusPerMemberP,
      projectedBonusPerMemberXp: config.friendVaults.baseVaultBonusXp,
      boostPctReward: config.friendVaults.boostPctReward,
      boostDurationHours: config.friendVaults.boostDurationHours,
      dropTableKey: config.friendVaults.dropTableKey,
      windowStartIso: win.startIso,
      windowEndIso: win.endIso,
      nextResetIso: win.nextResetIso,
      vaultStatus,
      members: memberRows.map((m) => ({
        userId: m.user_id,
        username: m.username,
        displayName: m.pub ? m.display_name : m.username,
        level: m.pub ? Number(m.level ?? 1) : 1,
        publicProfileEnabled: Boolean(m.pub),
        role: m.role,
        status: m.status,
        surveysCompleted: metricByUser.get(m.user_id) ?? 0,
        targetSurveys: target,
        isClean: cleanMap.get(m.user_id) ?? true,
        joinedAt: m.joined_at,
      })),
    };

    if (v.my_status === 'invited') pendingInvites.push(view);
    else vaults.push(view);
  }

  return {
    enabled: true,
    window: windowDto,
    limits,
    vaults,
    pendingInvites,
  };
}

export async function createFriendVault(
  platformId: string,
  ownerUserId: string,
  nameRaw: string
): Promise<{ vaultId: string }> {
  const config = await getEffectiveSocialConfig(platformId);
  if (!config.friendVaults.enabled) {
    throw new SocialGraphError(403, 'VAULTS_DISABLED', 'Friend Vaults are currently disabled.');
  }

  const name = nameRaw.trim().slice(0, 48);
  if (name.length < 2) {
    throw new SocialGraphError(400, 'INVALID_VAULT_NAME', 'Vault name must be 2–48 characters.');
  }

  if (containsExternalUrl(name)) {
    throw new SocialGraphError(400, 'INVALID_VAULT_NAME', 'Vault names cannot contain external links or URLs.');
  }
  if ((await checkTextAgainstBlocklist(name)).blocked) {
    throw new SocialGraphError(400, 'INVALID_VAULT_NAME', 'Vault name contains prohibited language.');
  }

  const elig = await evaluateSocialRewardEligibility(platformId, ownerUserId, config);
  if (
    !elig.eligible &&
    (elig.riskStatus === 'blocked' || elig.reviewStatus === 'confirmed_blocked' || elig.reviewStatus === 'pending_review')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'Your account is currently restricted from creating vaults.');
  }

  const counts = await getUserVaultCounts(platformId, ownerUserId);
  const maxOwned = Math.max(0, config.friendVaults.maxActiveVaultsPerOwner);
  if (counts.ownedVaultsCount >= maxOwned) {
    throw new SocialGraphError(
      400,
      'MAX_VAULTS_REACHED',
      maxOwned === 0
        ? 'Creating new Friend Vaults is currently paused.'
        : `You can own up to ${maxOwned} active Friend Vault${maxOwned === 1 ? '' : 's'}.`
    );
  }

  const maxTotal = Math.max(0, config.friendVaults.maxTotalVaultMemberships);
  if (maxTotal > 0 && counts.activeVaultsCount >= maxTotal) {
    throw new SocialGraphError(
      400,
      'MAX_VAULT_MEMBERSHIPS_REACHED',
      `You are already in ${counts.activeVaultsCount} of ${maxTotal} active vaults. Leave or archive a vault before creating another.`
    );
  }

  const nowIso = new Date().toISOString();
  const vaultId = `fv_${crypto.randomBytes(8).toString('hex')}`;
  await db
    .prepare(`
      INSERT INTO friend_vaults (id, platform_id, owner_user_id, name, status, current_streak_weeks, max_members, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'active', 0, ?, ?, ?)
    `)
    .run(vaultId, platformId, ownerUserId, name, config.friendVaults.maxMembers, nowIso, nowIso);

  await db
    .prepare(`
      INSERT INTO friend_vault_members (id, platform_id, vault_id, user_id, role, status, invited_by, joined_at, updated_at)
      VALUES (?, ?, ?, ?, 'owner', 'active', ?, ?, ?)
    `)
    .run(`fvm_${crypto.randomBytes(8).toString('hex')}`, platformId, vaultId, ownerUserId, ownerUserId, nowIso, nowIso);

  return { vaultId };
}

export async function inviteFriendToVault(
  platformId: string,
  ownerUserId: string,
  vaultId: string,
  friendUserId: string
): Promise<void> {
  const config = await getEffectiveSocialConfig(platformId);
  const vault = (await db
    .prepare(`SELECT id, owner_user_id, status FROM friend_vaults WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, vaultId)) as { id: string; owner_user_id: string; status: string } | undefined;

  if (!vault || vault.status !== 'active' || vault.owner_user_id !== ownerUserId) {
    throw new SocialGraphError(403, 'NOT_VAULT_OWNER', 'Only the vault owner can invite friends.');
  }

  const ownerElig = await evaluateSocialRewardEligibility(platformId, ownerUserId, config);
  if (
    !ownerElig.eligible &&
    (ownerElig.riskStatus === 'blocked' || ownerElig.reviewStatus === 'confirmed_blocked' || ownerElig.reviewStatus === 'pending_review')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'Your account is currently restricted from inviting members.');
  }

  const friendElig = await evaluateSocialRewardEligibility(platformId, friendUserId, config);
  if (
    !friendElig.eligible &&
    (friendElig.riskStatus === 'blocked' || friendElig.reviewStatus === 'confirmed_blocked')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'This member is currently unavailable for vault invites.');
  }

  // Must be accepted friends
  const [lowId, highId] = sortPair(ownerUserId, friendUserId);
  const friendship = (await db
    .prepare(`SELECT status FROM friendships WHERE platform_id = ? AND user_low_id = ? AND user_high_id = ? LIMIT 1`)
    .get(platformId, lowId, highId)) as { status: string } | undefined;
  if (!friendship || friendship.status !== 'accepted') {
    throw new SocialGraphError(400, 'NOT_FRIENDS', 'You can only invite accepted friends to your vault.');
  }

  const slotCountRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM friend_vault_members
      WHERE platform_id = ? AND vault_id = ? AND status IN ('active', 'invited')
    `)
    .get(platformId, vaultId)) as { cnt: number };
  if (Number(slotCountRow?.cnt ?? 0) >= config.friendVaults.maxMembers) {
    throw new SocialGraphError(
      400,
      'VAULT_FULL',
      `This vault is full (max ${config.friendVaults.maxMembers} members).`
    );
  }

  const friendCounts = await getUserVaultCounts(platformId, friendUserId);
  const maxTotal = Math.max(0, config.friendVaults.maxTotalVaultMemberships);
  if (maxTotal > 0 && friendCounts.activeVaultsCount >= maxTotal) {
    const fRow = (await db
      .prepare(`SELECT username FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
      .get(platformId, friendUserId)) as { username: string } | undefined;
    const handle = fRow?.username ? `@${fRow.username}` : 'This friend';
    throw new SocialGraphError(
      409,
      'FRIEND_MAX_VAULTS_REACHED',
      `${handle} is already in the maximum ${maxTotal} active vault${maxTotal === 1 ? '' : 's'}.`
    );
  }

  await assertSharedVaultLimitForCandidate({
    platformId,
    vaultId,
    candidateUserId: friendUserId,
    candidateIsSelf: false,
    config,
  });

  const nowIso = new Date().toISOString();
  const existing = (await db
    .prepare(`SELECT id, status FROM friend_vault_members WHERE platform_id = ? AND vault_id = ? AND user_id = ? LIMIT 1`)
    .get(platformId, vaultId, friendUserId)) as { id: string; status: string } | undefined;

  if (existing) {
    if (existing.status === 'active' || existing.status === 'invited') {
      throw new SocialGraphError(409, 'ALREADY_IN_VAULT', 'This friend is already in or invited to this vault.');
    }
    await db
      .prepare(`UPDATE friend_vault_members SET status = 'invited', invited_by = ?, left_at = NULL, updated_at = ? WHERE id = ?`)
      .run(ownerUserId, nowIso, existing.id);
  } else {
    await db
      .prepare(`
        INSERT INTO friend_vault_members (id, platform_id, vault_id, user_id, role, status, invited_by, updated_at)
        VALUES (?, ?, ?, ?, 'member', 'invited', ?, ?)
      `)
      .run(`fvm_${crypto.randomBytes(8).toString('hex')}`, platformId, vaultId, friendUserId, ownerUserId, nowIso);
  }
}

export async function acceptVaultInvite(platformId: string, userId: string, vaultId: string): Promise<void> {
  const config = await getEffectiveSocialConfig(platformId);
  const member = (await db
    .prepare(`SELECT id, status FROM friend_vault_members WHERE platform_id = ? AND vault_id = ? AND user_id = ? LIMIT 1`)
    .get(platformId, vaultId, userId)) as { id: string; status: string } | undefined;
  if (!member || member.status !== 'invited') {
    throw new SocialGraphError(404, 'INVITE_NOT_FOUND', 'Vault invite not found.');
  }

  const elig = await evaluateSocialRewardEligibility(platformId, userId, config);
  if (
    !elig.eligible &&
    (elig.riskStatus === 'blocked' || elig.reviewStatus === 'confirmed_blocked' || elig.reviewStatus === 'pending_review')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'Your account is currently restricted from joining vaults.');
  }

  const counts = await getUserVaultCounts(platformId, userId);
  const maxTotal = Math.max(0, config.friendVaults.maxTotalVaultMemberships);
  if (maxTotal > 0 && counts.activeVaultsCount >= maxTotal) {
    throw new SocialGraphError(
      400,
      'MAX_VAULT_MEMBERSHIPS_REACHED',
      `You're already in ${counts.activeVaultsCount} of ${maxTotal} active vaults. Leave or archive a vault before joining another.`
    );
  }

  await assertSharedVaultLimitForCandidate({
    platformId,
    vaultId,
    candidateUserId: userId,
    candidateIsSelf: true,
    config,
  });

  const activeCnt = (await db
    .prepare(`SELECT COUNT(*) AS cnt FROM friend_vault_members WHERE platform_id = ? AND vault_id = ? AND status = 'active'`)
    .get(platformId, vaultId)) as { cnt: number };
  if (Number(activeCnt?.cnt ?? 0) >= config.friendVaults.maxMembers) {
    throw new SocialGraphError(400, 'VAULT_FULL', 'This vault is already full.');
  }

  // Multi-account fraud detection: check for unwhitelisted shared device cluster with existing members
  const otherMembers = (await db
    .prepare(`SELECT user_id FROM friend_vault_members WHERE platform_id = ? AND vault_id = ? AND status = 'active'`)
    .all(platformId, vaultId)) as Array<{ user_id: string }>;
  for (const other of otherMembers) {
    const pairCheck = await evaluateFriendPairClean(platformId, userId, other.user_id, config);
    if (!pairCheck.whitelisted && pairCheck.reasons.includes('pair_shared_device')) {
      await addFraudSignal({
        platformId,
        userId,
        source: 'referral',
        signalCode: 'multi_account_vault',
        severity: 'high',
        scoreDelta: 20,
        details: { vaultId, matchedPeer: other.user_id },
        dedupeWindowMinutes: 60,
      });
      await recomputeUserRiskProfile(platformId, userId);
      break;
    }
  }

  const nowIso = new Date().toISOString();
  await db
    .prepare(`UPDATE friend_vault_members SET status = 'active', joined_at = ?, updated_at = ? WHERE id = ?`)
    .run(nowIso, nowIso, member.id);
}

export async function leaveOrKickVaultMember(
  platformId: string,
  actorUserId: string,
  vaultId: string,
  targetUserId: string
): Promise<void> {
  const vault = (await db
    .prepare(`SELECT id, owner_user_id FROM friend_vaults WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, vaultId)) as { id: string; owner_user_id: string } | undefined;
  if (!vault) {
    throw new SocialGraphError(404, 'VAULT_NOT_FOUND', 'Vault not found.');
  }

  const isSelf = actorUserId === targetUserId;
  const isOwner = vault.owner_user_id === actorUserId;
  if (!isSelf && !isOwner) {
    throw new SocialGraphError(403, 'FORBIDDEN', 'Only the vault owner can remove members.');
  }

  const nowIso = new Date().toISOString();
  if (isSelf && isOwner) {
    // Owner leaving archives the vault cleanly
    await db
      .prepare(`UPDATE friend_vaults SET status = 'archived', updated_at = ? WHERE id = ?`)
      .run(nowIso, vaultId);
    await db
      .prepare(`UPDATE friend_vault_members SET status = 'left', left_at = ?, updated_at = ? WHERE vault_id = ? AND status IN ('active', 'invited')`)
      .run(nowIso, nowIso, vaultId);
    return;
  }

  const newStatus = isSelf ? 'left' : 'kicked';
  await db
    .prepare(`
      UPDATE friend_vault_members
      SET status = ?, left_at = ?, updated_at = ?
      WHERE platform_id = ? AND vault_id = ? AND user_id = ?
    `)
    .run(newStatus, nowIso, nowIso, platformId, vaultId, targetUserId);
}

export async function getVaultSettlementHistory(platformId: string, vaultId: string, userId: string) {
  const member = (await db
    .prepare(`SELECT 1 AS ok FROM friend_vault_members WHERE platform_id = ? AND vault_id = ? AND user_id = ? LIMIT 1`)
    .get(platformId, vaultId, userId)) as { ok: number } | undefined;
  if (!member) {
    throw new SocialGraphError(403, 'FORBIDDEN', 'Not a member of this vault.');
  }

  const rows = (await db
    .prepare(`
      SELECT s.*, v.name AS vault_name
      FROM friend_vault_settlements s
      INNER JOIN friend_vaults v ON v.id = s.vault_id
      WHERE s.platform_id = ? AND s.vault_id = ?
      ORDER BY s.settled_at DESC
      LIMIT 12
    `)
    .all(platformId, vaultId)) as Array<any>;

  return rows.map((r) => ({
    id: r.id,
    vaultId: r.vault_id,
    vaultName: r.vault_name,
    windowStartIso: r.window_start_iso,
    windowEndIso: r.window_end_iso,
    status: r.status,
    targetSurveysPerMember: Number(r.target_surveys_per_member ?? 0),
    eligibleMembersCount: Number(r.eligible_members_count ?? 0),
    activeMembersCount: Number(r.active_members_count ?? 0),
    streakWeekNum: Number(r.streak_week_num ?? 0),
    totalAwardedP: Number(r.total_awarded_p ?? 0),
    totalAwardedXp: Number(r.total_awarded_xp ?? 0),
    skipReason: r.skip_reason ?? null,
    settledBy: r.settled_by,
    settledAt: r.settled_at,
  }));
}

export async function settleFriendVaultsForWindow(params: {
  platformId: string;
  windowStartIso?: string;
  windowEndIso?: string;
  settledBy?: 'auto' | 'admin';
  dryRun?: boolean;
  now?: Date;
}) {
  const config = await getEffectiveSocialConfig(params.platformId);
  const now = params.now ?? new Date();
  const prevWin = getPreviousFriendVaultWindow(config, now);
  const windowStartIso = params.windowStartIso ?? prevWin.startIso;
  const windowEndIso = params.windowEndIso ?? prevWin.endIso;
  const settledBy = params.settledBy ?? 'auto';

  if (!config.friendVaults.enabled) {
    return {
      windowStartIso,
      windowEndIso,
      vaultsChecked: 0,
      vaultsPaid: 0,
      totalAwardedP: 0,
      results: [],
    };
  }

  const vaults = (await db
    .prepare(`SELECT id, name, owner_user_id, current_streak_weeks FROM friend_vaults WHERE platform_id = ? AND status = 'active'`)
    .all(params.platformId)) as Array<{
    id: string;
    name: string;
    owner_user_id: string;
    current_streak_weeks: number;
  }>;

  const metrics = await getNetCleanWindowMetrics({
    platformId: params.platformId,
    startIso: windowStartIso,
    endIso: windowEndIso,
    configOverride: config,
  });
  const metricByUser = new Map<string, number>(
    metrics.map((m) => [m.userId, Math.max(0, m.netSurveysCompleted)])
  );
  const target = config.friendVaults.minSurveysPerMemberPerWeek;
  const nowIso = now.toISOString();

  const results: Array<{ vaultId: string; status: string; totalAwardedP: number; skipReason: string | null }> = [];
  let vaultsPaid = 0;
  let totalAwardedP = 0;

  for (const vault of vaults) {
    const existing = (await db
      .prepare(`
        SELECT status, total_awarded_p, skip_reason
        FROM friend_vault_settlements
        WHERE platform_id = ? AND vault_id = ? AND window_start_iso = ?
        LIMIT 1
      `)
      .get(params.platformId, vault.id, windowStartIso)) as
      | { status: string; total_awarded_p: number; skip_reason: string | null }
      | undefined;
    if (existing) {
      results.push({
        vaultId: vault.id,
        status: existing.status,
        totalAwardedP: Number(existing.total_awarded_p ?? 0),
        skipReason: existing.skip_reason ?? 'already_settled',
      });
      continue;
    }

    const activeMembers = (await db
      .prepare(`
        SELECT m.user_id, u.username
        FROM friend_vault_members m
        INNER JOIN platform_users u ON u.platform_id = m.platform_id AND u.id = m.user_id
        WHERE m.platform_id = ? AND m.vault_id = ? AND m.status = 'active'
          AND (m.joined_at IS NULL OR m.joined_at < ?)
      `)
      .all(params.platformId, vault.id, windowEndIso)) as Array<{ user_id: string; username: string }>;

    if (activeMembers.length < config.friendVaults.minMembers) {
      if (!params.dryRun) {
        await db
          .prepare(`
            INSERT INTO friend_vault_settlements (
              id, platform_id, vault_id, window_start_iso, window_end_iso, status,
              target_surveys_per_member, eligible_members_count, active_members_count,
              streak_week_num, total_awarded_p, total_awarded_xp, skip_reason, settled_by, settled_at
            ) VALUES (?, ?, ?, ?, ?, 'skipped_incomplete', ?, 0, ?, ?, 0, 0, 'below_min_members', ?, ?)
            ON CONFLICT (platform_id, vault_id, window_start_iso) DO NOTHING
          `)
          .run(`fvs_${crypto.randomBytes(8).toString('hex')}`, params.platformId, vault.id, windowStartIso, windowEndIso, target, activeMembers.length, vault.current_streak_weeks, settledBy, nowIso);
      }
      results.push({ vaultId: vault.id, status: 'skipped_incomplete', totalAwardedP: 0, skipReason: 'below_min_members' });
      continue;
    }

    // Evaluate each member + pairwise fraud cluster checks
    const cleanMemberIds = new Set<string>();
    const fraudReasons: string[] = [];
    for (const m of activeMembers) {
      const check = await evaluateUserCleanInCluster(params.platformId, m.user_id, config);
      if (check.clean) cleanMemberIds.add(m.user_id);
      else fraudReasons.push(`${m.user_id}:${check.reasons.join('|')}`);
    }
    for (let i = 0; i < activeMembers.length; i++) {
      for (let j = i + 1; j < activeMembers.length; j++) {
        const pc = await evaluateFriendPairClean(
          params.platformId,
          activeMembers[i].user_id,
          activeMembers[j].user_id,
          config
        );
        if (!pc.clean) {
          cleanMemberIds.delete(activeMembers[i].user_id);
          cleanMemberIds.delete(activeMembers[j].user_id);
          fraudReasons.push(`pair:${activeMembers[i].user_id}:${activeMembers[j].user_id}:${pc.reasons.join('|')}`);
        }
      }
    }

    const allMembersHitTarget = activeMembers.every((m) => (metricByUser.get(m.user_id) ?? 0) >= target);
    let status:
      | 'paid'
      | 'partial_paid'
      | 'skipped_incomplete'
      | 'skipped_fraud'
      | 'skipped_cap'
      | 'skipped_pool_floor' = 'paid';
    let skipReason: string | null = null;
    let eligibleRecipients = activeMembers.filter((m) => cleanMemberIds.has(m.user_id));

    if (!allMembersHitTarget) {
      status = 'skipped_incomplete';
      skipReason = 'target_not_met';
      eligibleRecipients = [];
    } else if (config.friendVaults.requireAllMembersClean && cleanMemberIds.size < activeMembers.length) {
      status = 'skipped_fraud';
      skipReason = Array.from(new Set(fraudReasons)).join(';');
      eligibleRecipients = [];
    } else if (eligibleRecipients.length === 0) {
      status = 'skipped_fraud';
      skipReason = 'no_eligible_members';
    } else if (eligibleRecipients.length < activeMembers.length) {
      status = 'partial_paid';
      skipReason = 'flagged_members_excluded';
    }

    const extraMembers = Math.max(0, activeMembers.length - config.friendVaults.minMembers);
    const requestedPerMemberP =
      config.friendVaults.baseVaultBonusP + extraMembers * config.friendVaults.perExtraMemberBonusP;
    const requestedXp = config.friendVaults.baseVaultBonusXp;
    const nextStreakWeek = status === 'paid' || status === 'partial_paid' ? Number(vault.current_streak_weeks ?? 0) + 1 : 0;

    let vaultTotalP = 0;
    let vaultTotalXp = 0;
    const settlementId = `fvs_${crypto.randomBytes(8).toString('hex')}`;

    if (!params.dryRun) {
      const inserted = await db
        .prepare(`
          INSERT INTO friend_vault_settlements (
            id, platform_id, vault_id, window_start_iso, window_end_iso, status,
            target_surveys_per_member, eligible_members_count, active_members_count,
            streak_week_num, total_awarded_p, total_awarded_xp, skip_reason, settled_by, settled_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
          ON CONFLICT (platform_id, vault_id, window_start_iso) DO NOTHING
        `)
        .run(
          settlementId,
          params.platformId,
          vault.id,
          windowStartIso,
          windowEndIso,
          status,
          target,
          eligibleRecipients.length,
          activeMembers.length,
          nextStreakWeek,
          skipReason,
          settledBy,
          nowIso
        );
      if (Number(inserted.changes ?? 0) === 0) continue;

      if (eligibleRecipients.length > 0) {
        let hitAnyFloor = false;
        let hitAnyCap = false;

        for (const recipient of eligibleRecipients) {
          // Enforce worst-case pairWeeklyCapP across any other vault member
          let maxPairUsed = 0;
          for (const other of eligibleRecipients) {
            if (other.user_id === recipient.user_id) continue;
            const [lo, hi] = sortPair(recipient.user_id, other.user_id);
            const used = await getPairWeeklyBonusUsedP(params.platformId, lo, hi, windowStartIso, windowEndIso);
            if (used > maxPairUsed) maxPairUsed = used;
          }

          const capRes = await computeCappedSocialBonusP({
            platformId: params.platformId,
            userId: recipient.user_id,
            requestedBonusP: requestedPerMemberP,
            poolKey: config.friendVaults.fundingPool,
            pairWeeklyUsedP: maxPairUsed,
            configOverride: config,
            now,
          });
          if (capRes.cappedReasons.some((c) => c.startsWith('pool_floor_'))) hitAnyFloor = true;
          if (capRes.cappedReasons.length > 0) hitAnyCap = true;

          const awardedP = capRes.allowedBonusP;
          const idempKey = `friend_vault:${vault.id}:${windowStartIso}:${recipient.user_id}`;

          if (awardedP > 0 || requestedXp > 0) {
            const tx = await executeAtomicLedgerMutation({
              platformId: params.platformId,
              userId: recipient.user_id,
              txType: 'friend_vault_bonus',
              amount: awardedP,
              xpDelta: requestedXp,
              referenceType: 'friend_vault',
              referenceId: settlementId,
              idempotencyKey: idempKey,
              metadata: {
                vaultId: vault.id,
                vaultName: vault.name,
                streakWeekNum: nextStreakWeek,
                windowStartIso,
                windowEndIso,
                cappedReasons: capRes.cappedReasons,
              },
            });
            if (!tx.duplicate && awardedP > 0) {
              await recordPlatformFinanceEvent({
                platformId: params.platformId,
                entryType: 'friend_vault_payout',
                category: 'perk',
                masterDeltaP: 0,
                userDeltaP: awardedP,
                poolDeltas: { [config.friendVaults.fundingPool]: -awardedP, users: awardedP },
                userId: recipient.user_id,
                referenceType: 'friend_vault',
                referenceId: settlementId,
                note: `Friend Vault "${vault.name}" wk ${nextStreakWeek} (${config.friendVaults.fundingPool} -P${awardedP} → Users +P${awardedP})`,
                idempotencyKey: `fin_${idempKey}`,
                metadata: { vaultId: vault.id, streakWeekNum: nextStreakWeek },
              });
            }
          }

          const boostRes = await grantVaultTimedBoost({
            platformId: params.platformId,
            userId: recipient.user_id,
            pctRequested: config.friendVaults.boostPctReward,
            durationHours: config.friendVaults.boostDurationHours,
            sourceRefId: settlementId,
            config,
          });

          let dropGrantId: string | null = null;
          if (config.friendVaults.dropTableKey) {
            const chest = await grantDropChest({
              platformId: params.platformId,
              userId: recipient.user_id,
              sourceType: 'friend_vault',
              sourceRefId: settlementId,
              tableKey: config.friendVaults.dropTableKey,
              idempotencyKey: `fv_drop:${vault.id}:${windowStartIso}:${recipient.user_id}`,
              note: `Friend Vault "${vault.name}" unlock reward`,
              configOverride: config,
            });
            if (chest.granted) dropGrantId = chest.grantId ?? null;
          }

          if (config.friendVaults.badgeKey) {
            await awardUserBadge({
              platformId: params.platformId,
              userId: recipient.user_id,
              badgeKey: config.friendVaults.badgeKey,
              sourceTypeFallback: 'custom',
              metadata: { vaultId: vault.id, settlementId, streakWeekNum: nextStreakWeek },
            });
          }

          await db
            .prepare(`
              INSERT INTO friend_vault_member_payouts (
                id, settlement_id, platform_id, vault_id, user_id, surveys_completed,
                requested_p, awarded_p, awarded_xp, boost_pct_requested, boost_pct_applied,
                drop_grant_id, status, capped_reasons_json, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (settlement_id, user_id) DO NOTHING
            `)
            .run(
              `fvmp_${crypto.randomBytes(8).toString('hex')}`,
              settlementId,
              params.platformId,
              vault.id,
              recipient.user_id,
              metricByUser.get(recipient.user_id) ?? 0,
              requestedPerMemberP,
              awardedP,
              requestedXp,
              config.friendVaults.boostPctReward,
              boostRes.boostPctApplied,
              dropGrantId,
              awardedP > 0 || requestedXp > 0 || boostRes.boostPctApplied > 0 ? 'paid' : 'capped',
              JSON.stringify(capRes.cappedReasons),
              nowIso
            );

          vaultTotalP += awardedP;
          vaultTotalXp += requestedXp;
        }

        if (vaultTotalP === 0 && requestedXp === 0 && config.friendVaults.boostPctReward === 0) {
          status = hitAnyFloor ? 'skipped_pool_floor' : hitAnyCap ? 'skipped_cap' : status;
        }

        await db
          .prepare(`
            UPDATE friend_vault_settlements
            SET status = ?, total_awarded_p = ?, total_awarded_xp = ?
            WHERE id = ?
          `)
          .run(status, vaultTotalP, vaultTotalXp, settlementId);

        if (status === 'paid' || status === 'partial_paid') {
          await db
            .prepare(`UPDATE friend_vaults SET current_streak_weeks = ?, updated_at = ? WHERE id = ?`)
            .run(nextStreakWeek, nowIso, vault.id);

          await emitActivityFeedEvent({
            platformId: params.platformId,
            userId: vault.owner_user_id,
            eventType: 'friend_vault_win',
            actorHandleFallback: activeMembers[0]?.username ?? 'member',
            amountP: vaultTotalP,
            amountXp: vaultTotalXp,
            metricValue: nextStreakWeek,
            label: `Unlocked a Friend Vault (${activeMembers.length} friends)`,
            dedupeKey: `friend_vault:${vault.id}:${windowStartIso}`,
            configOverride: config,
          });
        }
      } else {
        await db
          .prepare(`UPDATE friend_vaults SET current_streak_weeks = 0, updated_at = ? WHERE id = ?`)
          .run(nowIso, vault.id);
      }
    } else if (eligibleRecipients.length > 0) {
      vaultTotalP = requestedPerMemberP * eligibleRecipients.length;
    }

    if (status === 'paid' || status === 'partial_paid') vaultsPaid += 1;
    totalAwardedP += vaultTotalP;
    results.push({ vaultId: vault.id, status, totalAwardedP: vaultTotalP, skipReason });
  }

  return {
    windowStartIso,
    windowEndIso,
    vaultsChecked: vaults.length,
    vaultsPaid,
    totalAwardedP,
    results,
  };
}
