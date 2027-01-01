import { db } from './db.ts';
import {
  applyStaffRiskAction,
  computeDemographicMatch,
  getFraudPolicy,
  normalizeDemographicsForFraud,
  removeWhitelistPairs,
  sortUserPair,
  upsertFraudCase,
  whitelistClusterPairs,
  type NormalizedFraudDemographics,
} from './fraud.ts';
import type { FraudReviewStatus, RiskStatus } from './types.ts';

function isLoopbackIp(ip?: string | null): boolean {
  const clean = String(ip ?? '').trim();
  return !clean || clean === '127.0.0.1' || clean === '::1' || clean.startsWith('127.');
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface LinkGraph {
  neighbors: Map<string, Map<string, Set<string>>>;
  allUserIds: Set<string>;
}

function addEdge(graph: LinkGraph, a: string, b: string, matchType: string) {
  if (!a || !b || a === b) return;
  graph.allUserIds.add(a);
  graph.allUserIds.add(b);
  if (!graph.neighbors.has(a)) graph.neighbors.set(a, new Map());
  if (!graph.neighbors.has(b)) graph.neighbors.set(b, new Map());
  const ab = graph.neighbors.get(a)!;
  const ba = graph.neighbors.get(b)!;
  if (!ab.has(b)) ab.set(b, new Set());
  if (!ba.has(a)) ba.set(a, new Set());
  ab.get(b)!.add(matchType);
  ba.get(a)!.add(matchType);
}

async function buildPlatformLinkGraph(platformId: string): Promise<{
  graph: LinkGraph;
  whitelistPairs: Set<string>;
}> {
  const graph: LinkGraph = { neighbors: new Map(), allUserIds: new Set() };

  // 1. Shared IP and Device links from user_security_events (ignore loopback dev noise)
  const eventRows = (await db
    .prepare(`
      SELECT DISTINCT user_id, ip_hash, ip_address, device_hash
      FROM user_security_events
      WHERE platform_id = ? AND user_id IS NOT NULL
    `)
    .all(platformId)) as Array<{
    user_id: string;
    ip_hash: string | null;
    ip_address: string | null;
    device_hash: string | null;
  }>;

  const byIp = new Map<string, Set<string>>();
  const byDevice = new Map<string, Set<string>>();

  for (const r of eventRows) {
    if (!r.user_id) continue;
    const loopback = isLoopbackIp(r.ip_address);
    if (!loopback && r.ip_hash) {
      if (!byIp.has(r.ip_hash)) byIp.set(r.ip_hash, new Set());
      byIp.get(r.ip_hash)!.add(r.user_id);
    }
    if (!loopback && r.device_hash) {
      if (!byDevice.has(r.device_hash)) byDevice.set(r.device_hash, new Set());
      byDevice.get(r.device_hash)!.add(r.user_id);
    }
  }

  for (const [, userSet] of byIp) {
    if (userSet.size < 2 || userSet.size > 25) continue;
    const arr = Array.from(userSet);
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        addEdge(graph, arr[i], arr[j], 'shared_ip');
      }
    }
  }

  for (const [, userSet] of byDevice) {
    if (userSet.size < 2 || userSet.size > 25) continue;
    const arr = Array.from(userSet);
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        addEdge(graph, arr[i], arr[j], 'shared_device');
      }
    }
  }

  // 2. Referral links
  const refRows = (await db
    .prepare(`SELECT id, referred_by FROM platform_users WHERE platform_id = ? AND referred_by IS NOT NULL AND referred_by != ''`)
    .all(platformId)) as Array<{ id: string; referred_by: string }>;
  for (const r of refRows) {
    addEdge(graph, r.id, r.referred_by, 'referral');
  }

  // 3. Profile similarity signal links
  const profileSigs = (await db
    .prepare(`
      SELECT user_id, details FROM fraud_signals
      WHERE platform_id = ? AND signal_code = 'profile_similarity'
    `)
    .all(platformId)) as Array<{ user_id: string; details: string }>;
  for (const sig of profileSigs) {
    const details = safeParseJson<Record<string, unknown>>(sig.details, {});
    const peerId = typeof details.matchedUserId === 'string' ? details.matchedUserId : '';
    if (peerId) {
      addEdge(graph, sig.user_id, peerId, 'profile_match');
    }
  }

  // 4. Existing whitelist pairs
  const wlRows = (await db
    .prepare(`SELECT user_a_id, user_b_id FROM fraud_whitelist WHERE platform_id = ?`)
    .all(platformId)) as Array<{ user_a_id: string; user_b_id: string }>;
  const whitelistPairs = new Set<string>();
  for (const w of wlRows) {
    const [a, b] = sortUserPair(w.user_a_id, w.user_b_id);
    whitelistPairs.add(`${a}:${b}`);
  }

  return { graph, whitelistPairs };
}

function getConnectedComponents(graph: LinkGraph): string[][] {
  const visited = new Set<string>();
  const components: string[][] = [];
  for (const node of graph.allUserIds) {
    if (visited.has(node)) continue;
    const queue = [node];
    const comp: string[] = [];
    visited.add(node);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      comp.push(curr);
      const nb = graph.neighbors.get(curr);
      if (!nb) continue;
      for (const next of nb.keys()) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (comp.length >= 2) {
      comp.sort();
      components.push(comp);
    }
  }
  return components;
}

function isClusterFullyWhitelisted(memberIds: string[], whitelistPairs: Set<string>): boolean {
  if (memberIds.length < 2) return false;
  for (let i = 0; i < memberIds.length; i++) {
    for (let j = i + 1; j < memberIds.length; j++) {
      const [a, b] = sortUserPair(memberIds[i], memberIds[j]);
      if (!whitelistPairs.has(`${a}:${b}`)) return false;
    }
  }
  return true;
}

function effectiveReviewStatus(
  riskStatus: RiskStatus,
  userStatus: string,
  caseStatus: string | null | undefined,
  isWhitelisted: boolean
): FraudReviewStatus {
  if (isWhitelisted) return 'whitelisted';
  if (
    caseStatus &&
    ['pending_review', 'approved', 'approved_hold', 'confirmed_blocked', 'cleared', 'whitelisted'].includes(caseStatus)
  ) {
    return caseStatus as FraudReviewStatus;
  }
  if (riskStatus === 'blocked' || userStatus === 'suspended') {
    return 'pending_review';
  }
  return 'none';
}

export async function getFraudOverview(platformId: string) {
  const [policy, { graph, whitelistPairs }] = await Promise.all([
    getFraudPolicy(platformId),
    buildPlatformLinkGraph(platformId),
  ]);

  const usersRows = (await db
    .prepare(`
      SELECT u.id, u.username, u.email, u.display_name, u.status AS user_status, u.balance, u.xp, u.level,
             u.profile_completeness_pct, u.onboarding_completed, u.created_at,
             COALESCE(r.risk_score, 0) AS risk_score,
             COALESCE(r.risk_status, 'clear') AS risk_status,
             COALESCE(r.payout_hold, 0) AS payout_hold,
             COALESCE(r.flags, '[]') AS flags,
             COALESCE(r.last_ip_subnet, '') AS last_ip_subnet,
             COALESCE(r.last_country, '') AS last_country,
             COALESCE(r.last_timezone, '') AS last_timezone,
             COALESCE(r.manual_override_reason, '') AS manual_override_reason,
             COALESCE(r.last_evaluated_at, '') AS last_evaluated_at,
             c.review_status AS case_review_status,
             c.trigger_reason AS case_trigger_reason,
             c.review_note AS case_review_note,
             c.reviewed_by AS case_reviewed_by,
             c.reviewed_by_type AS case_reviewed_by_type,
             c.reviewed_at AS case_reviewed_at,
             c.ai_verdict AS case_ai_verdict,
             COALESCE((
               SELECT SUM(p.amount) FROM payout_requests p
               WHERE p.platform_id = u.platform_id AND p.user_id = u.id AND p.status IN ('pending', 'approved')
             ), 0) AS pending_payout_p
      FROM platform_users u
      LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
      LEFT JOIN fraud_cases c ON c.platform_id = u.platform_id AND c.user_id = u.id
      WHERE u.platform_id = ?
      ORDER BY COALESCE(r.risk_score, 0) DESC, u.created_at DESC
    `)
    .all(platformId)) as Array<Record<string, unknown>>;

  const userMap = new Map<string, Record<string, unknown>>();
  for (const row of usersRows) {
    userMap.set(String(row.id), row);
  }

  const components = getConnectedComponents(graph);
  const userClusterMap = new Map<string, { clusterId: string; clusterKey: string; memberIds: string[]; matchTypes: string[]; whitelisted: boolean }>();
  const clusters: Array<{
    clusterId: string;
    clusterKey: string;
    memberIds: string[];
    members: Array<{
      id: string;
      username: string;
      email: string;
      riskScore: number;
      riskStatus: RiskStatus;
      reviewStatus: FraudReviewStatus;
      userStatus: string;
      balanceP: number;
      pendingPayoutP: number;
    }>;
    matchTypes: string[];
    maxRiskScore: number;
    totalBalanceP: number;
    totalPendingPayoutP: number;
    pendingReviewCount: number;
    whitelisted: boolean;
    ipSubnet: string;
    lastActivityAt: string;
  }> = [];

  components.forEach((memberIds, idx) => {
    const validIds = memberIds.filter((id) => userMap.has(id));
    if (validIds.length < 2) return;
    const matchTypeSet = new Set<string>();
    for (const a of validIds) {
      const nb = graph.neighbors.get(a);
      if (!nb) continue;
      for (const [b, types] of nb.entries()) {
        if (!validIds.includes(b)) continue;
        for (const t of types) matchTypeSet.add(t);
      }
    }
    const matchTypes = Array.from(matchTypeSet).sort();
    // Only surface clusters that have risk/network/profile signals (ignore pure benign referrals unless also flagged)
    const hasRiskEdge = matchTypes.some((t) => t === 'shared_ip' || t === 'shared_device' || t === 'profile_match');
    const anyFlagged = validIds.some((id) => {
      const u = userMap.get(id)!;
      return Number(u.risk_score ?? 0) > 0 || String(u.risk_status) !== 'clear' || String(u.user_status) !== 'active';
    });
    if (!hasRiskEdge && !anyFlagged) return;

    const whitelisted = isClusterFullyWhitelisted(validIds, whitelistPairs);
    const clusterKey = validIds.slice(0, 4).join(':');
    const clusterId = `cluster_${idx + 1}_${validIds[0].slice(0, 6)}`;

    let maxRiskScore = 0;
    let totalBalanceP = 0;
    let totalPendingPayoutP = 0;
    let pendingReviewCount = 0;
    let ipSubnet = '';
    let lastActivityAt = '';

    const members = validIds.map((id) => {
      const u = userMap.get(id)!;
      const riskScore = Number(u.risk_score ?? 0);
      const riskStatus = String(u.risk_status ?? 'clear') as RiskStatus;
      const userStatus = String(u.user_status ?? 'active');
      const reviewStatus = effectiveReviewStatus(
        riskStatus,
        userStatus,
        u.case_review_status ? String(u.case_review_status) : null,
        whitelisted
      );
      const balanceP = Number(u.balance ?? 0);
      const pendingPayoutP = Number(u.pending_payout_p ?? 0);
      if (riskScore > maxRiskScore) maxRiskScore = riskScore;
      totalBalanceP += balanceP;
      totalPendingPayoutP += pendingPayoutP;
      if (reviewStatus === 'pending_review') pendingReviewCount += 1;
      if (!ipSubnet && u.last_ip_subnet) ipSubnet = String(u.last_ip_subnet);
      const evalAt = String(u.last_evaluated_at || u.created_at || '');
      if (evalAt > lastActivityAt) lastActivityAt = evalAt;

      userClusterMap.set(id, { clusterId, clusterKey, memberIds: validIds, matchTypes, whitelisted });
      return {
        id,
        username: String(u.username),
        email: String(u.email),
        riskScore,
        riskStatus,
        reviewStatus,
        userStatus,
        balanceP,
        pendingPayoutP,
      };
    });

    clusters.push({
      clusterId,
      clusterKey,
      memberIds: validIds,
      members,
      matchTypes,
      maxRiskScore,
      totalBalanceP,
      totalPendingPayoutP,
      pendingReviewCount,
      whitelisted,
      ipSubnet,
      lastActivityAt,
    });
  });

  clusters.sort((a, b) => {
    if (a.whitelisted !== b.whitelisted) return a.whitelisted ? 1 : -1;
    if (b.pendingReviewCount !== a.pendingReviewCount) return b.pendingReviewCount - a.pendingReviewCount;
    if (b.maxRiskScore !== a.maxRiskScore) return b.maxRiskScore - a.maxRiskScore;
    return b.lastActivityAt.localeCompare(a.lastActivityAt);
  });

  const todayStartIso = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();

  const queue: Array<Record<string, unknown>> = [];
  const resolved: Array<Record<string, unknown>> = [];

  let pendingReviewCount = 0;
  let highRiskCount = 0;
  let totalHeldPayoutP = 0;
  let clearedTodayCount = 0;

  for (const row of usersRows) {
    const id = String(row.id);
    const riskScore = Number(row.risk_score ?? 0);
    const riskStatus = String(row.risk_status ?? 'clear') as RiskStatus;
    const userStatus = String(row.user_status ?? 'active');
    const payoutHold = Boolean(row.payout_hold);
    const flags = safeParseJson<string[]>(row.flags, []);
    const pendingPayoutP = Number(row.pending_payout_p ?? 0);
    const clusterInfo = userClusterMap.get(id);
    const reviewStatus = effectiveReviewStatus(
      riskStatus,
      userStatus,
      row.case_review_status ? String(row.case_review_status) : null,
      Boolean(clusterInfo?.whitelisted)
    );

    const isActionable =
      reviewStatus === 'pending_review' ||
      riskStatus === 'high_risk' ||
      riskStatus === 'watchlist' ||
      riskStatus === 'blocked' ||
      userStatus === 'suspended' ||
      payoutHold ||
      flags.length > 0 ||
      Boolean(clusterInfo && !clusterInfo.whitelisted);

    const isResolved = ['approved', 'approved_hold', 'confirmed_blocked', 'cleared', 'whitelisted'].includes(reviewStatus);

    if (reviewStatus === 'pending_review') pendingReviewCount += 1;
    if (riskStatus === 'high_risk' && reviewStatus !== 'approved' && reviewStatus !== 'cleared') highRiskCount += 1;
    if (payoutHold) totalHeldPayoutP += pendingPayoutP;
    if (
      (reviewStatus === 'cleared' || reviewStatus === 'approved' || reviewStatus === 'whitelisted') &&
      row.case_reviewed_at &&
      String(row.case_reviewed_at) >= todayStartIso
    ) {
      clearedTodayCount += 1;
    }

    if (!isActionable && !isResolved) continue;

    const item = {
      userId: id,
      username: String(row.username),
      email: String(row.email),
      userStatus,
      riskScore,
      riskStatus,
      reviewStatus,
      payoutHold,
      flags,
      clusterId: clusterInfo?.clusterId ?? null,
      clusterSize: clusterInfo?.memberIds.length ?? 1,
      matchTypes: clusterInfo?.matchTypes ?? [],
      pendingPayoutP,
      balanceP: Number(row.balance ?? 0),
      primaryReason:
        String(row.case_trigger_reason || '') ||
        flags[0] ||
        clusterInfo?.matchTypes[0] ||
        (userStatus === 'suspended' ? 'suspended' : 'flagged'),
      ipSubnet: String(row.last_ip_subnet ?? ''),
      createdAt: String(row.created_at),
      lastEvaluatedAt: String(row.last_evaluated_at || row.created_at),
      reviewedAt: row.case_reviewed_at ? String(row.case_reviewed_at) : null,
      reviewedBy: row.case_reviewed_by ? String(row.case_reviewed_by) : null,
      reviewedByType: row.case_reviewed_by_type ? String(row.case_reviewed_by_type) : '',
      reviewNote: String(row.case_review_note ?? ''),
      aiVerdict: row.case_ai_verdict ? String(row.case_ai_verdict) : null,
      isWhitelisted: Boolean(clusterInfo?.whitelisted),
    };

    if (reviewStatus === 'pending_review' || (!isResolved && isActionable)) {
      queue.push(item);
    } else if (isResolved) {
      resolved.push(item);
    }
  }

  queue.sort((a, b) => {
    const aPending = a.reviewStatus === 'pending_review' ? 1 : 0;
    const bPending = b.reviewStatus === 'pending_review' ? 1 : 0;
    if (bPending !== aPending) return bPending - aPending;
    if (Number(b.riskScore) !== Number(a.riskScore)) return Number(b.riskScore) - Number(a.riskScore);
    if (Number(b.pendingPayoutP) !== Number(a.pendingPayoutP)) return Number(b.pendingPayoutP) - Number(a.pendingPayoutP);
    return String(b.lastEvaluatedAt).localeCompare(String(a.lastEvaluatedAt));
  });

  resolved.sort((a, b) => String(b.reviewedAt || b.lastEvaluatedAt).localeCompare(String(a.reviewedAt || a.lastEvaluatedAt)));

  return {
    policy,
    summary: {
      pendingReviewCount,
      highRiskCount,
      activeClustersCount: clusters.filter((c) => !c.whitelisted).length,
      totalHeldPayoutP,
      clearedTodayCount,
      whitelistedPairsCount: whitelistPairs.size,
    },
    queue,
    clusters,
    resolved,
  };
}

export async function getFraudCaseDetail(platformId: string, focusUserId: string) {
  const [policy, { graph, whitelistPairs }] = await Promise.all([
    getFraudPolicy(platformId),
    buildPlatformLinkGraph(platformId),
  ]);

  // BFS from focusUserId to gather the full linked cluster
  const memberSet = new Set<string>([focusUserId]);
  const bfsQueue = [focusUserId];
  while (bfsQueue.length > 0 && memberSet.size < 25) {
    const curr = bfsQueue.shift()!;
    const nb = graph.neighbors.get(curr);
    if (!nb) continue;
    for (const next of nb.keys()) {
      if (!memberSet.has(next)) {
        memberSet.add(next);
        bfsQueue.push(next);
      }
    }
  }
  const memberIds = Array.from(memberSet).sort();
  const placeholders = memberIds.map(() => '?').join(',');

  const userRows = (await db
    .prepare(`
      SELECT u.id, u.username, u.email, u.display_name, u.status, u.demographics, u.profile_completeness_pct,
             u.onboarding_completed, u.balance, u.xp, u.level, u.referral_code, u.referred_by, u.created_at,
             COALESCE(r.risk_score, 0) AS risk_score,
             COALESCE(r.risk_status, 'clear') AS risk_status,
             COALESCE(r.payout_hold, 0) AS payout_hold,
             COALESCE(r.flags, '[]') AS flags,
             COALESCE(r.last_country, '') AS last_country,
             COALESCE(r.last_timezone, '') AS last_timezone,
             COALESCE(r.last_ip_subnet, '') AS last_ip_subnet,
             COALESCE(r.manual_override_reason, '') AS manual_override_reason,
             COALESCE(r.last_evaluated_at, '') AS last_evaluated_at,
             c.review_status AS case_review_status,
             c.cluster_key AS case_cluster_key,
             c.trigger_reason AS case_trigger_reason,
             c.review_note AS case_review_note,
             c.reviewed_by AS case_reviewed_by,
             c.reviewed_by_type AS case_reviewed_by_type,
             c.reviewed_at AS case_reviewed_at,
             c.ai_verdict AS case_ai_verdict,
             c.ai_confidence AS case_ai_confidence,
             c.ai_summary AS case_ai_summary,
             c.ai_recommended_action AS case_ai_recommended_action,
             c.ai_reviewed_at AS case_ai_reviewed_at
      FROM platform_users u
      LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
      LEFT JOIN fraud_cases c ON c.platform_id = u.platform_id AND c.user_id = u.id
      WHERE u.platform_id = ? AND u.id IN (${placeholders})
      ORDER BY u.created_at ASC
    `)
    .all(platformId, ...memberIds)) as Array<Record<string, unknown>>;

  if (!userRows.some((u) => String(u.id) === focusUserId)) {
    return null;
  }

  const usernameById = new Map<string, string>();
  for (const r of userRows) {
    usernameById.set(String(r.id), String(r.username));
  }

  const referrerIds = Array.from(
    new Set(userRows.map((r) => (r.referred_by ? String(r.referred_by) : '')).filter((id) => id && !usernameById.has(id)))
  );
  if (referrerIds.length > 0) {
    const rph = referrerIds.map(() => '?').join(',');
    const extRefs = (await db
      .prepare(`SELECT id, username FROM platform_users WHERE platform_id = ? AND id IN (${rph})`)
      .all(platformId, ...referrerIds)) as Array<{ id: string; username: string }>;
    for (const er of extRefs) usernameById.set(er.id, er.username);
  }

  // Payouts across cluster
  const payoutRows = (await db
    .prepare(`
      SELECT id, user_id, method, destination_masked, amount, status, reviewed_by, review_note, created_at, processed_at
      FROM payout_requests
      WHERE platform_id = ? AND user_id IN (${placeholders})
      ORDER BY created_at DESC
      LIMIT 60
    `)
    .all(platformId, ...memberIds)) as Array<Record<string, unknown>>;

  // Ledger earnings breakdown across cluster
  const ledgerRows = (await db
    .prepare(`
      SELECT id, user_id, tx_type, amount, xp_delta, reference_type, reference_id, metadata, created_at
      FROM ledger_transactions
      WHERE platform_id = ? AND user_id IN (${placeholders})
      ORDER BY created_at DESC
      LIMIT 200
    `)
    .all(platformId, ...memberIds)) as Array<Record<string, unknown>>;

  const pendingByUser = new Map<string, number>();
  let totalPendingPayoutP = 0;
  let totalPaidPayoutP = 0;
  for (const p of payoutRows) {
    const uid = String(p.user_id);
    const amt = Number(p.amount ?? 0);
    const st = String(p.status);
    if (st === 'pending' || st === 'approved') {
      pendingByUser.set(uid, (pendingByUser.get(uid) ?? 0) + amt);
      totalPendingPayoutP += amt;
    } else if (st === 'paid') {
      totalPaidPayoutP += amt;
    }
  }

  const earnedByUser = new Map<string, number>();
  const earningsByType = {
    surveysP: 0,
    referralsP: 0,
    arenaP: 0,
    perksP: 0,
    levelRewardsP: 0,
    adjustmentsP: 0,
  };
  for (const tx of ledgerRows) {
    const uid = String(tx.user_id);
    const txType = String(tx.tx_type);
    const amt = Number(tx.amount ?? 0);
    if (amt > 0 && txType !== 'payout_refund' && txType !== 'arena_refund') {
      earnedByUser.set(uid, (earnedByUser.get(uid) ?? 0) + amt);
    }
    if (txType === 'survey_credit' || txType === 'survey_reversal') earningsByType.surveysP += amt;
    else if (txType === 'referral_bonus') earningsByType.referralsP += amt;
    else if (txType === 'arena_prize' || txType === 'arena_entry' || txType === 'arena_refund') earningsByType.arenaP += amt;
    else if (txType === 'perk_credit') earningsByType.perksP += amt;
    else if (txType === 'level_reward') earningsByType.levelRewardsP += amt;
    else if (txType === 'admin_adjust') earningsByType.adjustmentsP += amt;
  }

  // Pairwise demographic matrix
  const demoById = new Map<string, NormalizedFraudDemographics>();
  for (const r of userRows) {
    demoById.set(String(r.id), normalizeDemographicsForFraud(r.demographics));
  }

  const sharedFieldsSet = new Set<string>();
  const matchedFieldsByUser = new Map<string, Set<string>>();
  for (const id of memberIds) matchedFieldsByUser.set(id, new Set());

  const memberComparisons: Array<{
    userAId: string;
    userBId: string;
    userAName: string;
    userBName: string;
    matchedFields: string[];
    matchPct: number;
    strongMatch: boolean;
    exactIdentityTuple: boolean;
    networkLinkTypes: string[];
  }> = [];

  for (let i = 0; i < userRows.length; i++) {
    for (let j = i + 1; j < userRows.length; j++) {
      const idA = String(userRows[i].id);
      const idB = String(userRows[j].id);
      const demoA = demoById.get(idA)!;
      const demoB = demoById.get(idB)!;
      const match = computeDemographicMatch(demoA, demoB);
      const nbTypes = graph.neighbors.get(idA)?.get(idB);
      const networkLinkTypes = nbTypes ? Array.from(nbTypes).sort() : [];

      for (const f of match.matchedFields) {
        const cleanField = f === 'birthYear_close' ? 'birthYear' : f;
        sharedFieldsSet.add(cleanField);
        matchedFieldsByUser.get(idA)?.add(cleanField);
        matchedFieldsByUser.get(idB)?.add(cleanField);
      }

      memberComparisons.push({
        userAId: idA,
        userBId: idB,
        userAName: usernameById.get(idA) ?? idA,
        userBName: usernameById.get(idB) ?? idB,
        matchedFields: match.matchedFields,
        matchPct: match.matchPct,
        strongMatch: match.strongMatch,
        exactIdentityTuple: match.exactIdentityTuple,
        networkLinkTypes,
      });
    }
  }

  const isWhitelisted = memberIds.length >= 2 && isClusterFullyWhitelisted(memberIds, whitelistPairs);

  const members = userRows.map((r) => {
    const id = String(r.id);
    const riskStatus = String(r.risk_status ?? 'clear') as RiskStatus;
    const userStatus = String(r.status ?? 'active');
    const matchTypeSet = new Set<string>();
    const nb = graph.neighbors.get(id);
    if (nb) {
      for (const [peerId, types] of nb.entries()) {
        if (peerId !== id && memberSet.has(peerId)) {
          for (const t of types) matchTypeSet.add(t);
        }
      }
    }
    return {
      id,
      username: String(r.username),
      email: String(r.email),
      displayName: String(r.display_name),
      status: userStatus,
      createdAt: String(r.created_at),
      onboardingCompleted: Boolean(r.onboarding_completed),
      profileCompletenessPct: Number(r.profile_completeness_pct ?? 0),
      balanceP: Number(r.balance ?? 0),
      xp: Number(r.xp ?? 0),
      level: Number(r.level ?? 1),
      referralCode: String(r.referral_code ?? ''),
      referredBy: r.referred_by ? String(r.referred_by) : null,
      referredByUsername: r.referred_by ? usernameById.get(String(r.referred_by)) ?? null : null,
      riskScore: Number(r.risk_score ?? 0),
      riskStatus,
      reviewStatus: effectiveReviewStatus(
        riskStatus,
        userStatus,
        r.case_review_status ? String(r.case_review_status) : null,
        isWhitelisted
      ),
      payoutHold: Boolean(r.payout_hold),
      flags: safeParseJson<string[]>(r.flags, []),
      manualOverrideReason: String(r.manual_override_reason ?? ''),
      lastCountry: String(r.last_country ?? ''),
      lastTimezone: String(r.last_timezone ?? ''),
      lastIpSubnet: String(r.last_ip_subnet ?? ''),
      pendingPayoutP: pendingByUser.get(id) ?? 0,
      totalEarnedP: earnedByUser.get(id) ?? 0,
      matchTypes: Array.from(matchTypeSet).sort(),
      demographics: demoById.get(id)!,
      matchedDemographicFields: Array.from(matchedFieldsByUser.get(id) ?? []),
      isFocusUser: id === focusUserId,
    };
  });

  const focusRow = userRows.find((r) => String(r.id) === focusUserId)!;
  const focusMember = members.find((m) => m.id === focusUserId)!;

  // Signals across cluster
  const signalRows = (await db
    .prepare(`
      SELECT id, user_id, source, signal_code, severity, score_delta, details, resolved_at, resolved_by, created_at
      FROM fraud_signals
      WHERE platform_id = ? AND user_id IN (${placeholders})
      ORDER BY created_at DESC
      LIMIT 100
    `)
    .all(platformId, ...memberIds)) as Array<Record<string, unknown>>;

  const signals = signalRows.map((s) => ({
    id: String(s.id),
    userId: String(s.user_id),
    username: usernameById.get(String(s.user_id)) ?? String(s.user_id),
    source: String(s.signal_code) === 'profile_similarity' ? 'profile' : String(s.source),
    signalCode: String(s.signal_code),
    severity: String(s.severity),
    scoreDelta: Number(s.score_delta ?? 0),
    details: safeParseJson<Record<string, unknown>>(s.details, {}),
    resolvedAt: s.resolved_at ? String(s.resolved_at) : null,
    resolvedBy: s.resolved_by ? String(s.resolved_by) : null,
    createdAt: String(s.created_at),
  }));

  // Combined timeline across cluster
  const secEventRows = (await db
    .prepare(`
      SELECT id, user_id, event_type, ip_address, ip_subnet, country_code, timezone, device_hash, risk_delta, metadata, created_at
      FROM user_security_events
      WHERE platform_id = ? AND user_id IN (${placeholders})
      ORDER BY created_at DESC
      LIMIT 100
    `)
    .all(platformId, ...memberIds)) as Array<Record<string, unknown>>;

  const auditRows = (await db
    .prepare(`
      SELECT id, actor_type, actor_id, action, target_id, diff, created_at
      FROM audit_logs
      WHERE platform_id = ? AND target_id IN (${placeholders})
      ORDER BY created_at DESC
      LIMIT 50
    `)
    .all(platformId, ...memberIds)) as Array<Record<string, unknown>>;

  const timeline: Array<{
    id: string;
    category: 'auth' | 'profile' | 'referral' | 'payout' | 'earning' | 'staff' | 'activity';
    userId: string;
    username: string;
    label: string;
    detail: string;
    riskDelta?: number;
    amountP?: number;
    createdAt: string;
  }> = [];

  for (const ev of secEventRows) {
    const type = String(ev.event_type);
    const meta = safeParseJson<Record<string, unknown>>(ev.metadata, {});
    const category =
      type === 'profile_update'
        ? 'profile'
        : type === 'payout_request'
          ? 'payout'
          : type === 'register' || type === 'login_success' || type === 'login_failed'
            ? meta.hasReferral
              ? 'referral'
              : 'auth'
            : 'activity';
    const ipTxt = ev.ip_address ? `IP ${String(ev.ip_address)}` : '';
    const tzTxt = ev.timezone ? String(ev.timezone) : '';
    const devTxt = ev.device_hash ? `dev:${String(ev.device_hash).slice(0, 8)}` : '';
    timeline.push({
      id: `sec_${ev.id}`,
      category,
      userId: String(ev.user_id),
      username: usernameById.get(String(ev.user_id)) ?? String(ev.user_id),
      label: type.replace(/_/g, ' '),
      detail: [ipTxt, tzTxt, devTxt].filter(Boolean).join(' · '),
      riskDelta: Number(ev.risk_delta ?? 0) || undefined,
      createdAt: String(ev.created_at),
    });
  }

  for (const p of payoutRows) {
    timeline.push({
      id: `pay_${p.id}`,
      category: 'payout',
      userId: String(p.user_id),
      username: usernameById.get(String(p.user_id)) ?? String(p.user_id),
      label: `payout ${String(p.status)}`,
      detail: `${String(p.method)} · ${String(p.destination_masked)}${p.review_note ? ` · ${String(p.review_note)}` : ''}`,
      amountP: Number(p.amount ?? 0),
      createdAt: String(p.created_at),
    });
  }

  for (const tx of ledgerRows.slice(0, 50)) {
    const txType = String(tx.tx_type);
    if (txType === 'payout_hold') continue;
    timeline.push({
      id: `led_${tx.id}`,
      category: txType === 'referral_bonus' ? 'referral' : 'earning',
      userId: String(tx.user_id),
      username: usernameById.get(String(tx.user_id)) ?? String(tx.user_id),
      label: txType.replace(/_/g, ' '),
      detail: tx.reference_type ? String(tx.reference_type).replace(/_/g, ' ') : '',
      amountP: Number(tx.amount ?? 0),
      createdAt: String(tx.created_at),
    });
  }

  for (const al of auditRows) {
    const diff = safeParseJson<Record<string, unknown>>(al.diff, {});
    const note = typeof diff.reason === 'string' && diff.reason ? ` · "${diff.reason}"` : '';
    timeline.push({
      id: `aud_${al.id}`,
      category: 'staff',
      userId: String(al.target_id),
      username: usernameById.get(String(al.target_id)) ?? String(al.target_id),
      label: String(al.action).replace(/\./g, ' '),
      detail: `by ${String(al.actor_type)} ${String(al.actor_id).slice(0, 8)}${note}`,
      createdAt: String(al.created_at),
    });
  }

  timeline.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // Existing whitelist entries among cluster
  const whitelistedPairs: Array<{ userAId: string; userBId: string; userAName: string; userBName: string }> = [];
  for (let i = 0; i < memberIds.length; i++) {
    for (let j = i + 1; j < memberIds.length; j++) {
      const [a, b] = sortUserPair(memberIds[i], memberIds[j]);
      if (whitelistPairs.has(`${a}:${b}`)) {
        whitelistedPairs.push({
          userAId: a,
          userBId: b,
          userAName: usernameById.get(a) ?? a,
          userBName: usernameById.get(b) ?? b,
        });
      }
    }
  }

  return {
    policy,
    focusUserId,
    clusterKey: memberIds.slice(0, 4).join(':'),
    isWhitelisted,
    caseRecord: {
      reviewStatus: focusMember.reviewStatus,
      triggerReason: String(focusRow.case_trigger_reason ?? ''),
      reviewNote: String(focusRow.case_review_note ?? ''),
      reviewedBy: focusRow.case_reviewed_by ? String(focusRow.case_reviewed_by) : null,
      reviewedByType: focusRow.case_reviewed_by_type ? String(focusRow.case_reviewed_by_type) : '',
      reviewedAt: focusRow.case_reviewed_at ? String(focusRow.case_reviewed_at) : null,
      aiVerdict: focusRow.case_ai_verdict ? String(focusRow.case_ai_verdict) : null,
      aiConfidence: focusRow.case_ai_confidence != null ? Number(focusRow.case_ai_confidence) : null,
      aiSummary: focusRow.case_ai_summary ? String(focusRow.case_ai_summary) : null,
      aiRecommendedAction: focusRow.case_ai_recommended_action ? String(focusRow.case_ai_recommended_action) : null,
      aiReviewedAt: focusRow.case_ai_reviewed_at ? String(focusRow.case_ai_reviewed_at) : null,
    },
    members,
    demographicMatrix: {
      sharedFields: Array.from(sharedFieldsSet).sort(),
      memberComparisons,
    },
    signals,
    financialExposure: {
      totalBalanceP: members.reduce((s, m) => s + m.balanceP, 0),
      totalPendingPayoutP,
      totalPaidPayoutP,
      earningsByType,
      payouts: payoutRows.map((p) => ({
        id: String(p.id),
        userId: String(p.user_id),
        username: usernameById.get(String(p.user_id)) ?? String(p.user_id),
        method: String(p.method),
        destinationMasked: String(p.destination_masked),
        amount: Number(p.amount ?? 0),
        status: String(p.status),
        reviewedBy: p.reviewed_by ? String(p.reviewed_by) : null,
        reviewNote: String(p.review_note ?? ''),
        createdAt: String(p.created_at),
        processedAt: p.processed_at ? String(p.processed_at) : null,
      })),
    },
    timeline: timeline.slice(0, 120),
    whitelistedPairs,
  };
}

export type BulkFraudAction =
  | 'approve_restore'
  | 'approve_hold'
  | 'confirm_block'
  | 'clear_signals'
  | 'whitelist'
  | 'remove_whitelist';

export async function applyBulkFraudAction(params: {
  platformId: string;
  userIds: string[];
  action: BulkFraudAction;
  staffId: string;
  reason?: string;
}) {
  const { platformId, action, staffId, reason = '' } = params;
  const userIds = Array.from(new Set(params.userIds.filter(Boolean)));
  if (userIds.length === 0) {
    throw new Error('No user IDs provided.');
  }

  if (action === 'whitelist') {
    await whitelistClusterPairs(platformId, userIds, staffId, reason);
    for (const uid of userIds) {
      await applyStaffRiskAction({ platformId, userId: uid, action: 'clear', staffId, reason });
      await upsertFraudCase({
        platformId,
        userId: uid,
        reviewStatus: 'whitelisted',
        reviewNote: reason,
        reviewedBy: staffId,
        reviewedByType: 'staff',
      });
    }
  } else if (action === 'remove_whitelist') {
    await removeWhitelistPairs(platformId, userIds);
    for (const uid of userIds) {
      await upsertFraudCase({
        platformId,
        userId: uid,
        reviewStatus: 'none',
        reviewNote: reason,
        reviewedBy: staffId,
        reviewedByType: 'staff',
      });
    }
  } else {
    for (const uid of userIds) {
      if (action === 'approve_restore') {
        await applyStaffRiskAction({ platformId, userId: uid, action: 'unblock', staffId, reason });
        await applyStaffRiskAction({ platformId, userId: uid, action: 'release_payouts', staffId, reason });
        await upsertFraudCase({
          platformId,
          userId: uid,
          reviewStatus: 'approved',
          reviewNote: reason,
          reviewedBy: staffId,
          reviewedByType: 'staff',
        });
      } else if (action === 'approve_hold') {
        await applyStaffRiskAction({ platformId, userId: uid, action: 'watchlist', staffId, reason });
        await applyStaffRiskAction({ platformId, userId: uid, action: 'hold_payouts', staffId, reason });
        await upsertFraudCase({
          platformId,
          userId: uid,
          reviewStatus: 'approved_hold',
          reviewNote: reason,
          reviewedBy: staffId,
          reviewedByType: 'staff',
        });
      } else if (action === 'confirm_block') {
        await applyStaffRiskAction({ platformId, userId: uid, action: 'block', staffId, reason });
        await upsertFraudCase({
          platformId,
          userId: uid,
          reviewStatus: 'confirmed_blocked',
          reviewNote: reason,
          reviewedBy: staffId,
          reviewedByType: 'staff',
        });
      } else if (action === 'clear_signals') {
        await applyStaffRiskAction({ platformId, userId: uid, action: 'clear', staffId, reason });
        await upsertFraudCase({
          platformId,
          userId: uid,
          reviewStatus: 'cleared',
          reviewNote: reason,
          reviewedBy: staffId,
          reviewedByType: 'staff',
        });
      }
    }
  }

  return { affectedCount: userIds.length, action };
}
