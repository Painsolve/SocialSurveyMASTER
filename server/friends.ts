import crypto from 'node:crypto';
import { db } from './db.ts';
import { addFraudSignal, isPairWhitelisted, recomputeUserRiskProfile } from './fraud.ts';
import {
  evaluateSocialRewardEligibility,
  getEffectiveSocialConfig,
} from './socialGuardrails.ts';
import type { SocialEconomyConfig } from './types.ts';

export class SocialGraphError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function sortPair(userA: string, userB: string): [string, string] {
  return userA < userB ? [userA, userB] : [userB, userA];
}

export interface FriendPeerDto {
  friendshipId: string;
  userId: string;
  username: string;
  displayName: string;
  level: number;
  publicProfileEnabled: boolean;
  featuredBadgeTitle: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'blocked';
  direction: 'incoming' | 'outgoing' | 'mutual';
  origin: 'username' | 'invite_link' | 'referral';
  isReferralLinked: boolean;
  pairStreakWeeks: number;
  createdAt: string;
  updatedAt: string;
}

export interface FriendInviteLinkDto {
  id: string;
  code: string;
  usesCount: number;
  maxUses: number;
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface PairClusterCheckResult {
  clean: boolean;
  reasons: string[];
  whitelisted: boolean;
}

/**
 * Read-only fraud & cluster check for a pair of friends.
 * Never mutates fraud_signals so calling it on live progress views is safe and spam-free.
 */
export async function evaluateFriendPairClean(
  platformId: string,
  userIdA: string,
  userIdB: string,
  configOverride?: SocialEconomyConfig
): Promise<PairClusterCheckResult> {
  const config = configOverride ?? (await getEffectiveSocialConfig(platformId));
  const [eligA, eligB] = await Promise.all([
    evaluateSocialRewardEligibility(platformId, userIdA, config),
    evaluateSocialRewardEligibility(platformId, userIdB, config),
  ]);

  const reasons: string[] = [];
  if (!eligA.eligible) reasons.push(...eligA.reasons.map((r) => `userA:${r}`));
  if (!eligB.eligible) reasons.push(...eligB.reasons.map((r) => `userB:${r}`));

  const whitelisted = await isPairWhitelisted(platformId, userIdA, userIdB);
  if (!whitelisted) {
    // 1. Direct shared IP/device overlap between the two friends (telemetry events + stored risk profile)
    const directIp = (await db
      .prepare(`
        SELECT 1 AS hit
        FROM user_security_events a
        INNER JOIN user_security_events b
          ON a.platform_id = b.platform_id
          AND a.ip_hash = b.ip_hash
          AND a.ip_hash != ''
        WHERE a.platform_id = ? AND a.user_id = ? AND b.user_id = ?
        LIMIT 1
      `)
      .get(platformId, userIdA, userIdB)) as { hit: number } | undefined;

    const directDevice = (await db
      .prepare(`
        SELECT 1 AS hit
        FROM user_security_events a
        INNER JOIN user_security_events b
          ON a.platform_id = b.platform_id
          AND a.device_hash = b.device_hash
          AND a.device_hash != ''
        WHERE a.platform_id = ? AND a.user_id = ? AND b.user_id = ?
        LIMIT 1
      `)
      .get(platformId, userIdA, userIdB)) as { hit: number } | undefined;

    const riskRows = (await db
      .prepare(`
        SELECT user_id, signup_ip_hash, last_ip_hash, last_device_hash
        FROM user_risk_profiles
        WHERE platform_id = ? AND user_id IN (?, ?)
      `)
      .all(platformId, userIdA, userIdB)) as Array<{
      user_id: string;
      signup_ip_hash: string;
      last_ip_hash: string;
      last_device_hash: string;
    }>;

    let storedIpMatch = false;
    let storedDeviceMatch = false;
    if (riskRows.length === 2) {
      const a = riskRows[0];
      const b = riskRows[1];
      const aIps = new Set([a.signup_ip_hash, a.last_ip_hash].filter(Boolean));
      const bIps = new Set([b.signup_ip_hash, b.last_ip_hash].filter(Boolean));
      for (const ip of aIps) {
        if (bIps.has(ip)) {
          storedIpMatch = true;
          break;
        }
      }
      if (a.last_device_hash && b.last_device_hash && a.last_device_hash === b.last_device_hash) {
        storedDeviceMatch = true;
      }
    }

    if (directDevice || storedDeviceMatch) reasons.push('pair_shared_device');
    if (directIp || storedIpMatch) reasons.push('pair_shared_ip');

    // 2. Check if either user shares unwhitelisted device/IP cluster with any blocked/pending_review account
    const checkFlaggedCluster = async (targetUserId: string, label: 'userA' | 'userB') => {
      const hit = (await db
        .prepare(`
          SELECT other.user_id
          FROM user_security_events me
          INNER JOIN user_security_events other
            ON other.platform_id = me.platform_id
            AND other.user_id != me.user_id
            AND (
              (me.device_hash != '' AND other.device_hash = me.device_hash)
              OR (me.ip_hash != '' AND other.ip_hash = me.ip_hash)
            )
          LEFT JOIN user_risk_profiles r
            ON r.platform_id = other.platform_id AND r.user_id = other.user_id
          LEFT JOIN fraud_cases fc
            ON fc.platform_id = other.platform_id AND fc.user_id = other.user_id
          WHERE me.platform_id = ?
            AND me.user_id = ?
            AND (
              COALESCE(r.risk_status, 'clear') = 'blocked'
              OR COALESCE(fc.review_status, 'none') IN ('confirmed_blocked', 'pending_review')
            )
          LIMIT 5
        `)
        .all(platformId, targetUserId)) as Array<{ user_id: string }>;

      for (const row of hit) {
        const peerAllowed = await isPairWhitelisted(platformId, targetUserId, row.user_id);
        if (!peerAllowed) {
          reasons.push(`${label}:flagged_cluster`);
          return;
        }
      }
    };

    await checkFlaggedCluster(userIdA, 'userA');
    await checkFlaggedCluster(userIdB, 'userB');
  }

  return {
    clean: reasons.length === 0,
    reasons: Array.from(new Set(reasons)),
    whitelisted,
  };
}

/**
 * Checks whether a single user is clean and not tied to an unwhitelisted blocked/pending_review cluster.
 */
export async function evaluateUserCleanInCluster(
  platformId: string,
  userId: string,
  configOverride?: SocialEconomyConfig
): Promise<{ clean: boolean; reasons: string[] }> {
  const config = configOverride ?? (await getEffectiveSocialConfig(platformId));
  const elig = await evaluateSocialRewardEligibility(platformId, userId, config);
  const reasons: string[] = [...elig.reasons];

  const clusterHits = (await db
    .prepare(`
      SELECT DISTINCT other.user_id
      FROM user_security_events me
      INNER JOIN user_security_events other
        ON other.platform_id = me.platform_id
        AND other.user_id != me.user_id
        AND (
          (me.device_hash != '' AND other.device_hash = me.device_hash)
          OR (me.ip_hash != '' AND other.ip_hash = me.ip_hash)
        )
      LEFT JOIN user_risk_profiles r
        ON r.platform_id = other.platform_id AND r.user_id = other.user_id
      LEFT JOIN fraud_cases fc
        ON fc.platform_id = other.platform_id AND fc.user_id = other.user_id
      WHERE me.platform_id = ?
        AND me.user_id = ?
        AND (
          COALESCE(r.risk_status, 'clear') = 'blocked'
          OR COALESCE(fc.review_status, 'none') IN ('confirmed_blocked', 'pending_review')
        )
      LIMIT 5
    `)
    .all(platformId, userId)) as Array<{ user_id: string }>;

  for (const row of clusterHits) {
    const whitelisted = await isPairWhitelisted(platformId, userId, row.user_id);
    if (!whitelisted) {
      reasons.push('flagged_cluster');
      break;
    }
  }

  return { clean: reasons.length === 0, reasons: Array.from(new Set(reasons)) };
}

export async function isReferralLinkedPair(
  platformId: string,
  userIdA: string,
  userIdB: string
): Promise<boolean> {
  const row = (await db
    .prepare(`
      SELECT 1 AS linked
      FROM platform_users
      WHERE platform_id = ?
        AND ((id = ? AND referred_by = ?) OR (id = ? AND referred_by = ?))
      LIMIT 1
    `)
    .get(platformId, userIdA, userIdB, userIdB, userIdA)) as { linked: number } | undefined;
  return Boolean(row);
}

/**
 * Removes any shared active/invited vault ties between two unfriended or blocked users.
 */
async function removeSharedVaultTies(platformId: string, userA: string, userB: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const shared = (await db
    .prepare(`
      SELECT v.id, v.owner_user_id
      FROM friend_vaults v
      INNER JOIN friend_vault_members ma ON ma.vault_id = v.id AND ma.user_id = ? AND ma.status IN ('active', 'invited')
      INNER JOIN friend_vault_members mb ON mb.vault_id = v.id AND mb.user_id = ? AND mb.status IN ('active', 'invited')
      WHERE v.platform_id = ? AND v.status = 'active'
    `)
    .all(userA, userB, platformId)) as Array<{ id: string; owner_user_id: string }>;

  for (const v of shared) {
    const memberToRemove = v.owner_user_id === userA ? userB : userA;
    await db
      .prepare(`
        UPDATE friend_vault_members
        SET status = 'left', left_at = ?, updated_at = ?
        WHERE platform_id = ? AND vault_id = ? AND user_id = ? AND role != 'owner'
      `)
      .run(nowIso, nowIso, platformId, v.id, memberToRemove);
  }
}

export async function listFriendsForUser(
  platformId: string,
  userId: string
): Promise<{
  friends: FriendPeerDto[];
  incomingRequests: FriendPeerDto[];
  outgoingRequests: FriendPeerDto[];
  blocked: FriendPeerDto[];
  inviteLinks: FriendInviteLinkDto[];
  limits: { maxActiveFriends: number; maxPendingOutgoing: number };
}> {
  const config = await getEffectiveSocialConfig(platformId);
  const rows = (await db
    .prepare(`
      SELECT
        f.id AS friendship_id,
        f.user_low_id,
        f.user_high_id,
        f.requested_by,
        f.status,
        f.blocked_by,
        f.origin,
        f.pair_streak_weeks,
        f.created_at,
        f.updated_at,
        u.id AS peer_id,
        u.username AS peer_username,
        u.display_name AS peer_display_name,
        u.level AS peer_level,
        COALESCE(u.public_profile_enabled, 1) AS peer_public_enabled,
        u.referred_by AS peer_referred_by,
        me.referred_by AS me_referred_by,
        b.title AS featured_badge_title
      FROM friendships f
      INNER JOIN platform_users me
        ON me.platform_id = f.platform_id AND me.id = ?
      INNER JOIN platform_users u
        ON u.platform_id = f.platform_id
        AND u.id = CASE WHEN f.user_low_id = ? THEN f.user_high_id ELSE f.user_low_id END
      LEFT JOIN badge_definitions b
        ON b.platform_id = u.platform_id AND b.badge_key = u.featured_badge_key AND b.is_active = 1
      WHERE f.platform_id = ? AND (f.user_low_id = ? OR f.user_high_id = ?)
      ORDER BY f.updated_at DESC
    `)
    .all(userId, userId, platformId, userId, userId)) as Array<{
    friendship_id: string;
    user_low_id: string;
    user_high_id: string;
    requested_by: string;
    status: 'pending' | 'accepted' | 'declined' | 'blocked';
    blocked_by: string | null;
    origin: 'username' | 'invite_link' | 'referral';
    pair_streak_weeks: number;
    created_at: string;
    updated_at: string;
    peer_id: string;
    peer_username: string;
    peer_display_name: string;
    peer_level: number;
    peer_public_enabled: number;
    peer_referred_by: string | null;
    me_referred_by: string | null;
    featured_badge_title: string | null;
  }>;

  const friends: FriendPeerDto[] = [];
  const incomingRequests: FriendPeerDto[] = [];
  const outgoingRequests: FriendPeerDto[] = [];
  const blocked: FriendPeerDto[] = [];

  for (const r of rows) {
    if (r.status === 'declined') continue;
    if (r.status === 'blocked' && r.blocked_by !== userId) continue;

    const isPublic = Boolean(r.peer_public_enabled);
    const dto: FriendPeerDto = {
      friendshipId: r.friendship_id,
      userId: r.peer_id,
      username: r.peer_username,
      displayName: isPublic ? r.peer_display_name : r.peer_username,
      level: isPublic ? Number(r.peer_level ?? 1) : 1,
      publicProfileEnabled: isPublic,
      featuredBadgeTitle: isPublic ? r.featured_badge_title ?? null : null,
      status: r.status,
      direction:
        r.status === 'accepted'
          ? 'mutual'
          : r.requested_by === userId
            ? 'outgoing'
            : 'incoming',
      origin: r.origin,
      isReferralLinked: r.peer_referred_by === userId || r.me_referred_by === r.peer_id,
      pairStreakWeeks: Number(r.pair_streak_weeks ?? 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };

    if (r.status === 'accepted') friends.push(dto);
    else if (r.status === 'pending' && r.requested_by === userId) outgoingRequests.push(dto);
    else if (r.status === 'pending') incomingRequests.push(dto);
    else if (r.status === 'blocked') blocked.push(dto);
  }

  const inviteRows = (await db
    .prepare(`
      SELECT id, code, uses_count, max_uses, expires_at, is_active, created_at
      FROM friend_invite_codes
      WHERE platform_id = ? AND user_id = ? AND is_active = 1
      ORDER BY created_at DESC
      LIMIT 5
    `)
    .all(platformId, userId)) as Array<{
    id: string;
    code: string;
    uses_count: number;
    max_uses: number;
    expires_at: string | null;
    is_active: number;
    created_at: string;
  }>;

  return {
    friends,
    incomingRequests,
    outgoingRequests,
    blocked,
    inviteLinks: inviteRows.map((i) => ({
      id: i.id,
      code: i.code,
      usesCount: Number(i.uses_count ?? 0),
      maxUses: Number(i.max_uses ?? 10),
      expiresAt: i.expires_at ?? null,
      isActive: Boolean(i.is_active),
      createdAt: i.created_at,
    })),
    limits: {
      maxActiveFriends: config.friends.maxActiveFriends,
      maxPendingOutgoing: config.friends.maxPendingOutgoing,
    },
  };
}

export async function createOrRotateFriendInviteLink(
  platformId: string,
  userId: string
): Promise<FriendInviteLinkDto> {
  const config = await getEffectiveSocialConfig(platformId);
  if (!config.friends.enabled || !config.friends.inviteLinkEnabled) {
    throw new SocialGraphError(403, 'INVITE_LINKS_DISABLED', 'Friend invite links are currently disabled.');
  }

  const elig = await evaluateSocialRewardEligibility(platformId, userId, config);
  if (
    !elig.eligible &&
    (elig.riskStatus === 'blocked' || elig.reviewStatus === 'confirmed_blocked' || elig.reviewStatus === 'pending_review')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'Your account is currently restricted from creating invite links.');
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + Math.max(1, config.friends.inviteLinkExpiresHours) * 3600_000
  ).toISOString();
  const code = `FR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const id = `fic_${crypto.randomBytes(8).toString('hex')}`;

  // Deactivate previous active links for this user so invite links remain clean and revocable
  await db
    .prepare(`UPDATE friend_invite_codes SET is_active = 0 WHERE platform_id = ? AND user_id = ? AND is_active = 1`)
    .run(platformId, userId);

  await db
    .prepare(`
      INSERT INTO friend_invite_codes (id, platform_id, user_id, code, uses_count, max_uses, expires_at, is_active, created_at)
      VALUES (?, ?, ?, ?, 0, ?, ?, 1, ?)
    `)
    .run(id, platformId, userId, code, config.friends.inviteLinkDefaultMaxUses, expiresAt, nowIso);

  return {
    id,
    code,
    usesCount: 0,
    maxUses: config.friends.inviteLinkDefaultMaxUses,
    expiresAt,
    isActive: true,
    createdAt: nowIso,
  };
}

export async function previewFriendInviteLink(
  platformId: string,
  codeRaw: string
): Promise<{
  code: string;
  username: string;
  displayName: string;
  publicProfileEnabled: boolean;
  expiresAt: string | null;
  spotsRemaining: number;
}> {
  const code = codeRaw.trim().toUpperCase();
  const row = (await db
    .prepare(`
      SELECT c.code, c.uses_count, c.max_uses, c.expires_at, c.is_active,
             u.username, u.display_name, COALESCE(u.public_profile_enabled, 1) AS pub, u.status
      FROM friend_invite_codes c
      INNER JOIN platform_users u ON u.platform_id = c.platform_id AND u.id = c.user_id
      WHERE c.platform_id = ? AND UPPER(c.code) = ?
      LIMIT 1
    `)
    .get(platformId, code)) as
    | {
        code: string;
        uses_count: number;
        max_uses: number;
        expires_at: string | null;
        is_active: number;
        username: string;
        display_name: string;
        pub: number;
        status: string;
      }
    | undefined;

  if (!row || !row.is_active || row.status !== 'active') {
    throw new SocialGraphError(404, 'INVITE_NOT_FOUND', 'This invite link is no longer active.');
  }
  if (row.expires_at && row.expires_at <= new Date().toISOString()) {
    throw new SocialGraphError(410, 'INVITE_EXPIRED', 'This invite link has expired.');
  }
  const remaining = Math.max(0, Number(row.max_uses) - Number(row.uses_count));
  if (remaining <= 0) {
    throw new SocialGraphError(410, 'INVITE_EXHAUSTED', 'This invite link has reached its limit.');
  }
  const isPub = Boolean(row.pub);
  return {
    code: row.code,
    username: row.username,
    displayName: isPub ? row.display_name : row.username,
    publicProfileEnabled: isPub,
    expiresAt: row.expires_at,
    spotsRemaining: remaining,
  };
}

export async function sendFriendRequest(params: {
  platformId: string;
  requesterId: string;
  username?: string;
  inviteCode?: string;
}): Promise<{ friendshipId: string; status: 'pending' | 'accepted'; origin: 'username' | 'invite_link' | 'referral' }> {
  const config = await getEffectiveSocialConfig(params.platformId);
  if (!config.friends.enabled) {
    throw new SocialGraphError(403, 'FRIENDS_DISABLED', 'Friends are currently disabled.');
  }

  const requesterElig = await evaluateSocialRewardEligibility(params.platformId, params.requesterId, config);
  if (
    !requesterElig.eligible &&
    (requesterElig.riskStatus === 'blocked' || requesterElig.reviewStatus === 'confirmed_blocked' || requesterElig.reviewStatus === 'pending_review')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'Your account is currently restricted from sending friend requests.');
  }

  let targetUserId: string | null = null;
  let origin: 'username' | 'invite_link' | 'referral' = 'username';
  let inviteCodeRowId: string | null = null;

  if (params.inviteCode && params.inviteCode.trim()) {
    if (!config.friends.inviteLinkEnabled) {
      throw new SocialGraphError(403, 'INVITE_LINKS_DISABLED', 'Friend invite links are disabled.');
    }
    const cleanCode = params.inviteCode.trim().toUpperCase();
    const inv = (await db
      .prepare(`
        SELECT id, user_id, uses_count, max_uses, expires_at, is_active
        FROM friend_invite_codes
        WHERE platform_id = ? AND UPPER(code) = ?
        LIMIT 1
      `)
      .get(params.platformId, cleanCode)) as
      | { id: string; user_id: string; uses_count: number; max_uses: number; expires_at: string | null; is_active: number }
      | undefined;

    if (!inv || !inv.is_active) {
      throw new SocialGraphError(404, 'INVITE_NOT_FOUND', 'Invite link not found or inactive.');
    }
    if (inv.expires_at && inv.expires_at <= new Date().toISOString()) {
      throw new SocialGraphError(410, 'INVITE_EXPIRED', 'This invite link has expired.');
    }
    if (Number(inv.uses_count) >= Number(inv.max_uses)) {
      throw new SocialGraphError(410, 'INVITE_EXHAUSTED', 'This invite link has reached its usage limit.');
    }
    targetUserId = inv.user_id;
    origin = 'invite_link';
    inviteCodeRowId = inv.id;
  } else if (params.username && params.username.trim()) {
    const cleanName = params.username.trim().replace(/^@+/, '').toLowerCase();
    const target = (await db
      .prepare(`
        SELECT id, status
        FROM platform_users
        WHERE platform_id = ? AND LOWER(username) = ?
        LIMIT 1
      `)
      .get(params.platformId, cleanName)) as { id: string; status: string } | undefined;

    if (!target || target.status !== 'active') {
      throw new SocialGraphError(404, 'USER_NOT_FOUND', 'Member not found.');
    }
    targetUserId = target.id;
  } else {
    throw new SocialGraphError(400, 'MISSING_TARGET', 'Provide a username or invite code.');
  }

  if (targetUserId === params.requesterId) {
    throw new SocialGraphError(400, 'CANNOT_ADD_SELF', 'You cannot add yourself as a friend.');
  }

  const targetActive = (await db
    .prepare(`SELECT status FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(params.platformId, targetUserId)) as { status: string } | undefined;
  if (!targetActive || targetActive.status !== 'active') {
    throw new SocialGraphError(404, 'USER_NOT_FOUND', 'Member is unavailable.');
  }

  const targetElig = await evaluateSocialRewardEligibility(params.platformId, targetUserId, config);
  if (
    !targetElig.eligible &&
    (targetElig.riskStatus === 'blocked' || targetElig.reviewStatus === 'confirmed_blocked')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'This member is currently unavailable.');
  }

  const referralLinked = await isReferralLinkedPair(params.platformId, params.requesterId, targetUserId);
  if (referralLinked && origin === 'username') origin = 'referral';

  const now = new Date();
  const nowIso = now.toISOString();
  const [lowId, highId] = sortPair(params.requesterId, targetUserId);

  const existing = (await db
    .prepare(`
      SELECT id, status, requested_by, blocked_by, cooldown_until
      FROM friendships
      WHERE platform_id = ? AND user_low_id = ? AND user_high_id = ?
      LIMIT 1
    `)
    .get(params.platformId, lowId, highId)) as
    | {
        id: string;
        status: 'pending' | 'accepted' | 'declined' | 'blocked';
        requested_by: string;
        blocked_by: string | null;
        cooldown_until: string | null;
      }
    | undefined;

  if (existing) {
    if (existing.status === 'blocked') {
      throw new SocialGraphError(403, 'FRIEND_BLOCKED', 'Unable to send a request to this member.');
    }
    if (existing.status === 'accepted') {
      throw new SocialGraphError(409, 'ALREADY_FRIENDS', 'You are already friends with this member.');
    }
    if (existing.status === 'pending') {
      // Mutual request auto-accepts cleanly!
      if (existing.requested_by !== params.requesterId) {
        await acceptFriendRequest(params.platformId, params.requesterId, existing.id);
        if (inviteCodeRowId) {
          await db
            .prepare(`UPDATE friend_invite_codes SET uses_count = uses_count + 1 WHERE id = ?`)
            .run(inviteCodeRowId);
        }
        return { friendshipId: existing.id, status: 'accepted', origin };
      }
      throw new SocialGraphError(409, 'REQUEST_PENDING', 'Friend request already sent.');
    }
    if (existing.status === 'declined' && existing.cooldown_until && existing.cooldown_until > nowIso) {
      throw new SocialGraphError(
        429,
        'REQUEST_COOLDOWN',
        'Please wait before sending another request to this member.'
      );
    }
  }

  // Enforce limits & daily anti-spam rate cap
  const activeCountRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM friendships
      WHERE platform_id = ? AND (user_low_id = ? OR user_high_id = ?) AND status = 'accepted'
    `)
    .get(params.platformId, params.requesterId, params.requesterId)) as { cnt: number };
  if (Number(activeCountRow?.cnt ?? 0) >= config.friends.maxActiveFriends) {
    throw new SocialGraphError(
      400,
      'MAX_FRIENDS_REACHED',
      `You have reached the maximum of ${config.friends.maxActiveFriends} friends.`
    );
  }

  const pendingOutRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM friendships
      WHERE platform_id = ? AND requested_by = ? AND status = 'pending'
    `)
    .get(params.platformId, params.requesterId)) as { cnt: number };
  if (Number(pendingOutRow?.cnt ?? 0) >= config.friends.maxPendingOutgoing) {
    throw new SocialGraphError(
      429,
      'MAX_PENDING_REACHED',
      'Too many pending outgoing requests. Wait for responses before sending more.'
    );
  }

  const dayAgoIso = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const dailySentRow = (await db
    .prepare(`
      SELECT COUNT(*) AS cnt FROM friendships
      WHERE platform_id = ? AND requested_by = ? AND updated_at >= ?
    `)
    .get(params.platformId, params.requesterId, dayAgoIso)) as { cnt: number };
  if (Number(dailySentRow?.cnt ?? 0) >= config.friends.maxRequestsPerDay) {
    throw new SocialGraphError(429, 'DAILY_REQUEST_LIMIT', 'Daily friend request limit reached.');
  }

  if (existing) {
    await db
      .prepare(`
        UPDATE friendships
        SET status = 'pending', requested_by = ?, origin = ?, cooldown_until = NULL, updated_at = ?
        WHERE id = ?
      `)
      .run(params.requesterId, origin, nowIso, existing.id);
    if (inviteCodeRowId) {
      await db.prepare(`UPDATE friend_invite_codes SET uses_count = uses_count + 1 WHERE id = ?`).run(inviteCodeRowId);
    }
    return { friendshipId: existing.id, status: 'pending', origin };
  }

  const id = `fr_${crypto.randomBytes(8).toString('hex')}`;
  await db
    .prepare(`
      INSERT INTO friendships (
        id, platform_id, user_low_id, user_high_id, requested_by, status, origin,
        pair_streak_weeks, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', ?, 0, ?, ?)
    `)
    .run(id, params.platformId, lowId, highId, params.requesterId, origin, nowIso, nowIso);

  if (inviteCodeRowId) {
    await db.prepare(`UPDATE friend_invite_codes SET uses_count = uses_count + 1 WHERE id = ?`).run(inviteCodeRowId);
  }

  return { friendshipId: id, status: 'pending', origin };
}

export async function acceptFriendRequest(
  platformId: string,
  userId: string,
  friendshipId: string
): Promise<void> {
  const config = await getEffectiveSocialConfig(platformId);
  const row = (await db
    .prepare(`
      SELECT id, user_low_id, user_high_id, requested_by, status
      FROM friendships
      WHERE platform_id = ? AND id = ?
      LIMIT 1
    `)
    .get(platformId, friendshipId)) as
    | { id: string; user_low_id: string; user_high_id: string; requested_by: string; status: string }
    | undefined;

  if (!row || (row.user_low_id !== userId && row.user_high_id !== userId)) {
    throw new SocialGraphError(404, 'REQUEST_NOT_FOUND', 'Friend request not found.');
  }
  if (row.status !== 'pending' || row.requested_by === userId) {
    throw new SocialGraphError(400, 'INVALID_REQUEST_STATE', 'This request cannot be accepted.');
  }

  const peerId = row.user_low_id === userId ? row.user_high_id : row.user_low_id;

  const userElig = await evaluateSocialRewardEligibility(platformId, userId, config);
  if (
    !userElig.eligible &&
    (userElig.riskStatus === 'blocked' || userElig.reviewStatus === 'confirmed_blocked' || userElig.reviewStatus === 'pending_review')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'Your account is currently restricted from accepting friend requests.');
  }
  const peerElig = await evaluateSocialRewardEligibility(platformId, peerId, config);
  if (
    !peerElig.eligible &&
    (peerElig.riskStatus === 'blocked' || peerElig.reviewStatus === 'confirmed_blocked')
  ) {
    throw new SocialGraphError(403, 'ACTION_NOT_PERMITTED', 'This member is currently unavailable.');
  }

  for (const checkId of [userId, peerId]) {
    const cnt = (await db
      .prepare(`
        SELECT COUNT(*) AS cnt FROM friendships
        WHERE platform_id = ? AND (user_low_id = ? OR user_high_id = ?) AND status = 'accepted'
      `)
      .get(platformId, checkId, checkId)) as { cnt: number };
    if (Number(cnt?.cnt ?? 0) >= config.friends.maxActiveFriends) {
      throw new SocialGraphError(400, 'MAX_FRIENDS_REACHED', 'Friend limit reached for one of the accounts.');
    }
  }

  // Multi-account detection: check if accepted friends share device or IP
  const pairCheck = await evaluateFriendPairClean(platformId, userId, peerId, config);
  if (!pairCheck.whitelisted) {
    if (pairCheck.reasons.includes('pair_shared_device')) {
      await addFraudSignal({
        platformId,
        userId,
        source: 'referral',
        signalCode: 'shared_device_friend',
        severity: 'medium',
        scoreDelta: 15,
        details: { matchedPeer: peerId },
        dedupeWindowMinutes: 60,
      });
      await addFraudSignal({
        platformId,
        userId: peerId,
        source: 'referral',
        signalCode: 'shared_device_friend',
        severity: 'medium',
        scoreDelta: 15,
        details: { matchedPeer: userId },
        dedupeWindowMinutes: 60,
      });
      await Promise.all([
        recomputeUserRiskProfile(platformId, userId),
        recomputeUserRiskProfile(platformId, peerId),
      ]);
    } else if (pairCheck.reasons.includes('pair_shared_ip')) {
      await addFraudSignal({
        platformId,
        userId,
        source: 'referral',
        signalCode: 'shared_ip_friend',
        severity: 'low',
        scoreDelta: 5,
        details: { matchedPeer: peerId },
        dedupeWindowMinutes: 60,
      });
      await addFraudSignal({
        platformId,
        userId: peerId,
        source: 'referral',
        signalCode: 'shared_ip_friend',
        severity: 'low',
        scoreDelta: 5,
        details: { matchedPeer: userId },
        dedupeWindowMinutes: 60,
      });
    }
  }

  const nowIso = new Date().toISOString();
  await db
    .prepare(`UPDATE friendships SET status = 'accepted', cooldown_until = NULL, updated_at = ? WHERE id = ?`)
    .run(nowIso, row.id);
}

export async function declineFriendRequest(
  platformId: string,
  userId: string,
  friendshipId: string
): Promise<void> {
  const config = await getEffectiveSocialConfig(platformId);
  const row = (await db
    .prepare(`
      SELECT id, user_low_id, user_high_id, requested_by, status
      FROM friendships
      WHERE platform_id = ? AND id = ?
      LIMIT 1
    `)
    .get(platformId, friendshipId)) as
    | { id: string; user_low_id: string; user_high_id: string; requested_by: string; status: string }
    | undefined;

  if (!row || (row.user_low_id !== userId && row.user_high_id !== userId)) {
    throw new SocialGraphError(404, 'REQUEST_NOT_FOUND', 'Friend request not found.');
  }
  if (row.status !== 'pending') {
    throw new SocialGraphError(400, 'INVALID_REQUEST_STATE', 'This request is no longer pending.');
  }

  const now = new Date();
  const cooldownUntil = new Date(
    now.getTime() + Math.max(0, config.friends.declineCooldownHours) * 3600_000
  ).toISOString();

  await db
    .prepare(`UPDATE friendships SET status = 'declined', cooldown_until = ?, updated_at = ? WHERE id = ?`)
    .run(cooldownUntil, now.toISOString(), row.id);
}

export async function removeFriend(
  platformId: string,
  userId: string,
  friendshipId: string
): Promise<void> {
  const row = (await db
    .prepare(`
      SELECT id, user_low_id, user_high_id, status
      FROM friendships
      WHERE platform_id = ? AND id = ?
      LIMIT 1
    `)
    .get(platformId, friendshipId)) as
    | { id: string; user_low_id: string; user_high_id: string; status: string }
    | undefined;

  if (!row || (row.user_low_id !== userId && row.user_high_id !== userId)) {
    throw new SocialGraphError(404, 'FRIENDSHIP_NOT_FOUND', 'Friendship not found.');
  }
  if (row.status === 'blocked') {
    throw new SocialGraphError(403, 'FRIEND_BLOCKED', 'Unblock this member to manage the connection.');
  }

  await removeSharedVaultTies(platformId, row.user_low_id, row.user_high_id);
  await db.prepare(`DELETE FROM friendships WHERE id = ?`).run(row.id);
}

export async function blockFriendOrUser(
  platformId: string,
  userId: string,
  friendshipIdOrUserId: { friendshipId?: string; targetUserId?: string }
): Promise<void> {
  let targetUserId = friendshipIdOrUserId.targetUserId ?? '';
  if (!targetUserId && friendshipIdOrUserId.friendshipId) {
    const row = (await db
      .prepare(`SELECT user_low_id, user_high_id FROM friendships WHERE platform_id = ? AND id = ? LIMIT 1`)
      .get(platformId, friendshipIdOrUserId.friendshipId)) as
      | { user_low_id: string; user_high_id: string }
      | undefined;
    if (!row || (row.user_low_id !== userId && row.user_high_id !== userId)) {
      throw new SocialGraphError(404, 'FRIENDSHIP_NOT_FOUND', 'Connection not found.');
    }
    targetUserId = row.user_low_id === userId ? row.user_high_id : row.user_low_id;
  }

  if (!targetUserId || targetUserId === userId) {
    throw new SocialGraphError(400, 'INVALID_TARGET', 'Invalid member target.');
  }

  const [lowId, highId] = sortPair(userId, targetUserId);
  const nowIso = new Date().toISOString();
  await removeSharedVaultTies(platformId, userId, targetUserId);

  const existing = (await db
    .prepare(`SELECT id FROM friendships WHERE platform_id = ? AND user_low_id = ? AND user_high_id = ? LIMIT 1`)
    .get(platformId, lowId, highId)) as { id: string } | undefined;

  if (existing) {
    await db
      .prepare(`
        UPDATE friendships
        SET status = 'blocked', blocked_by = ?, pair_streak_weeks = 0, cooldown_until = NULL, updated_at = ?
        WHERE id = ?
      `)
      .run(userId, nowIso, existing.id);
  } else {
    const id = `fr_${crypto.randomBytes(8).toString('hex')}`;
    await db
      .prepare(`
        INSERT INTO friendships (
          id, platform_id, user_low_id, user_high_id, requested_by, status, blocked_by,
          origin, pair_streak_weeks, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'blocked', ?, 'username', 0, ?, ?)
      `)
      .run(id, platformId, lowId, highId, userId, userId, nowIso, nowIso);
  }
}

export async function unblockFriend(
  platformId: string,
  userId: string,
  friendshipId: string
): Promise<void> {
  const row = (await db
    .prepare(`SELECT id, blocked_by, status FROM friendships WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, friendshipId)) as { id: string; blocked_by: string | null; status: string } | undefined;

  if (!row || row.status !== 'blocked' || row.blocked_by !== userId) {
    throw new SocialGraphError(404, 'BLOCK_NOT_FOUND', 'Block record not found.');
  }
  await db.prepare(`DELETE FROM friendships WHERE id = ?`).run(row.id);
}
