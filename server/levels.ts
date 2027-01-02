import crypto from 'node:crypto';
import { db } from './db.ts';
import type {
  LevelDefinition,
  LevelFeatureLockedMode,
  LevelFeatureUnlockRule,
  LevelRateBonuses,
  LevelRewardDefinition,
  LevelRewardGrantMode,
  LevelRewardType,
  PlatformLevelConfig,
  UserLevelProgress,
} from './types.ts';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function ensurePlatformLevelConfig(platformId: string): Promise<PlatformLevelConfig> {
  const existing = (await db
    .prepare(`SELECT * FROM platform_level_configs WHERE platform_id = ?`)
    .get(platformId)) as Record<string, unknown> | undefined;

  if (existing) {
    return {
      platformId: String(existing.platform_id),
      isEnabled: Boolean(existing.is_enabled),
      curveBaseXp: Math.max(25, Number(existing.curve_base_xp ?? 250)),
      curveGrowthFactor: Math.max(1, Math.min(3, Number(existing.curve_growth_factor ?? 1.35))),
      updatedAt: existing.updated_at ? String(existing.updated_at) : undefined,
    };
  }

  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO platform_level_configs (
      platform_id, is_enabled, curve_base_xp, curve_growth_factor, updated_by, updated_at
    )
    VALUES (?, 1, 250, 1.35, NULL, ?)
    ON CONFLICT (platform_id) DO NOTHING
  `).run(platformId, now);

  const lvlCount = (await db
    .prepare(`SELECT COUNT(*) AS count FROM platform_level_definitions WHERE platform_id = ?`)
    .get(platformId)) as { count: number };

  if (Number(lvlCount.count) === 0) {
    await db.prepare(`
      INSERT INTO platform_level_definitions (
        id, platform_id, level_number, title, xp_required_override,
        feature_unlocks, rewards, rate_bonuses, updated_by, updated_at
      )
      VALUES (?, ?, 1, 'Initiate', NULL, '[]', '[]', '{}', NULL, ?)
      ON CONFLICT (platform_id, level_number) DO NOTHING
    `).run(crypto.randomUUID(), platformId, now);
  }

  return {
    platformId,
    isEnabled: true,
    curveBaseXp: 250,
    curveGrowthFactor: 1.35,
    updatedAt: now,
  };
}

export async function getPlatformLevelDefinitions(platformId: string): Promise<LevelDefinition[]> {
  const rows = (await db
    .prepare(`
      SELECT *
      FROM platform_level_definitions
      WHERE platform_id = ?
      ORDER BY level_number ASC
    `)
    .all(platformId)) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row.id),
    platformId: String(row.platform_id),
    levelNumber: Number(row.level_number),
    title: String(row.title ?? ''),
    xpRequiredOverride:
      row.xp_required_override !== null && row.xp_required_override !== undefined
        ? Number(row.xp_required_override)
        : null,
    featureUnlocks: safeJsonParse<LevelFeatureUnlockRule[]>(row.feature_unlocks, []),
    rewards: safeJsonParse<LevelRewardDefinition[]>(row.rewards, []),
    rateBonuses: safeJsonParse<LevelRateBonuses>(row.rate_bonuses, {}),
  }));
}

export function buildLevelThresholdTable(
  config: PlatformLevelConfig,
  definitions: LevelDefinition[],
  maxLevel = 50
): Map<number, number> {
  const defsByLevel = new Map(definitions.map((d) => [d.levelNumber, d]));
  const thresholds = new Map<number, number>();
  thresholds.set(1, 0);

  let prev = 0;
  for (let lvl = 2; lvl <= maxLevel; lvl += 1) {
    const step = Math.max(
      25,
      Math.round((config.curveBaseXp * Math.pow(config.curveGrowthFactor, lvl - 2)) / 25) * 25
    );
    const computed = prev + step;
    const override = defsByLevel.get(lvl)?.xpRequiredOverride;
    const threshold =
      override !== null && override !== undefined && Number.isFinite(override)
        ? Math.max(prev + 25, Math.trunc(override))
        : computed;
    thresholds.set(lvl, threshold);
    prev = threshold;
  }
  return thresholds;
}

export function getXpRequiredForLevel(
  config: PlatformLevelConfig,
  definitions: LevelDefinition[],
  levelNumber: number
): number {
  const target = Math.max(1, Math.trunc(levelNumber));
  const table = buildLevelThresholdTable(config, definitions, Math.max(50, target + 2));
  return table.get(target) ?? 0;
}

export function resolveLevelTitle(definitions: LevelDefinition[], levelNumber: number): string {
  let bestLevel = -1;
  let bestTitle = '';
  for (const def of definitions) {
    const trimmed = def.title?.trim();
    if (!trimmed) continue;
    if (def.levelNumber <= levelNumber && def.levelNumber >= bestLevel) {
      bestLevel = def.levelNumber;
      bestTitle = trimmed;
    }
  }
  return bestTitle;
}

export async function computeLevelStateForXp(
  platformId: string,
  totalXp: number,
  preloadedConfig?: PlatformLevelConfig,
  preloadedDefinitions?: LevelDefinition[]
): Promise<UserLevelProgress> {
  const config = preloadedConfig ?? (await ensurePlatformLevelConfig(platformId));
  const definitions = preloadedDefinitions ?? (await getPlatformLevelDefinitions(platformId));

  const safeXp = Math.max(0, Math.trunc(Number(totalXp) || 0));
  const maxCheck = Math.max(100, ...definitions.map((d) => d.levelNumber + 10));
  const table = buildLevelThresholdTable(config, definitions, maxCheck);

  let level = 1;
  while (level < maxCheck - 1) {
    const nextReq = table.get(level + 1) ?? Number.MAX_SAFE_INTEGER;
    if (safeXp >= nextReq) {
      level += 1;
    } else {
      break;
    }
  }

  const currentLevelXp = table.get(level) ?? 0;
  const nextLevelXp = table.get(level + 1) ?? currentLevelXp + 1000;
  const xpIntoLevel = Math.max(0, safeXp - currentLevelXp);
  const xpNeededForNext = Math.max(1, nextLevelXp - currentLevelXp);
  const progressPct = Math.min(100, Math.max(0, Math.round((xpIntoLevel / xpNeededForNext) * 100)));
  const tierTitle = resolveLevelTitle(definitions, level);

  return {
    level,
    tierTitle,
    totalXp: safeXp,
    currentLevelXp,
    nextLevelXp,
    xpIntoLevel,
    xpNeededForNext,
    progressPct,
    levelsEnabled: config.isEnabled,
  };
}

export async function getLevelFeatureGates(platformId: string): Promise<
  Map<string, { unlockLevel: number; lockedMode: LevelFeatureLockedMode; label?: string }>
> {
  const config = await ensurePlatformLevelConfig(platformId);
  const gates = new Map<string, { unlockLevel: number; lockedMode: LevelFeatureLockedMode; label?: string }>();
  if (!config.isEnabled) return gates;

  const definitions = await getPlatformLevelDefinitions(platformId);
  for (const def of definitions) {
    for (const rule of def.featureUnlocks) {
      if (!rule.featureKey) continue;
      const existing = gates.get(rule.featureKey);
      // Use earliest defined unlock level if referenced multiple times
      if (!existing || def.levelNumber < existing.unlockLevel) {
        gates.set(rule.featureKey, {
          unlockLevel: def.levelNumber,
          lockedMode: rule.lockedMode === 'hidden' ? 'hidden' : 'disabled',
          label: rule.label?.trim() || `Unlocks at Level ${def.levelNumber}`,
        });
      }
    }
  }
  return gates;
}

export async function getCumulativeLevelBonuses(
  platformId: string,
  userLevel: number
): Promise<{ boostPctBonus: number; referralPctBonus: number; payoutMinDiscountPct: number }> {
  const config = await ensurePlatformLevelConfig(platformId);
  if (!config.isEnabled) {
    return { boostPctBonus: 0, referralPctBonus: 0, payoutMinDiscountPct: 0 };
  }

  const definitions = await getPlatformLevelDefinitions(platformId);
  let boostPctBonus = 0;
  let referralPctBonus = 0;
  let payoutMinDiscountPct = 0;

  for (const def of definitions) {
    if (def.levelNumber <= userLevel) {
      boostPctBonus += Math.max(0, Number(def.rateBonuses?.boostPctBonus ?? 0));
      referralPctBonus += Math.max(0, Number(def.rateBonuses?.referralPctBonus ?? 0));
      payoutMinDiscountPct += Math.max(0, Number(def.rateBonuses?.payoutMinDiscountPct ?? 0));
    }
  }

  return {
    boostPctBonus: Math.min(200, Math.round(boostPctBonus)),
    referralPctBonus: Math.min(100, Math.round(referralPctBonus)),
    payoutMinDiscountPct: Math.min(90, Math.round(payoutMinDiscountPct)),
  };
}

export interface PendingLevelRewardItem {
  levelNumber: number;
  reward: LevelRewardDefinition;
  creditAmount: number;
  creditXp: number;
  resolvedTitle: string;
}

export async function resolveRewardValue(
  platformId: string,
  reward: LevelRewardDefinition
): Promise<{ creditAmount: number; creditXp: number; resolvedTitle: string }> {
  if (reward.type === 'drop') {
    return {
      creditAmount: 0,
      creditXp: 0,
      resolvedTitle: reward.title || 'Mystery Chest',
    };
  }

  if (reward.type === 'badge') {
    return {
      creditAmount: 0,
      creditXp: 0,
      resolvedTitle: reward.title || 'Profile Badge',
    };
  }

  if (reward.type === 'xp') {
    return {
      creditAmount: 0,
      creditXp: Math.max(0, Math.trunc(Number(reward.amount ?? 0))),
      resolvedTitle: reward.title,
    };
  }

  if (reward.type === 'perk' && reward.perkId) {
    const perkRow = (await db
      .prepare(`SELECT title, reward, exp FROM perk_definitions WHERE platform_id = ? AND id = ?`)
      .get(platformId, reward.perkId)) as { title: string; reward: number; exp: number } | undefined;

    if (perkRow) {
      return {
        creditAmount: Math.max(0, Number(perkRow.reward ?? 0)) + Math.max(0, Math.trunc(Number(reward.amount ?? 0))),
        creditXp: Math.max(0, Number(perkRow.exp ?? 0)),
        resolvedTitle: reward.title || perkRow.title,
      };
    }
  }

  return {
    creditAmount: Math.max(0, Math.trunc(Number(reward.amount ?? 0))),
    creditXp: 0,
    resolvedTitle: reward.title,
  };
}

export async function getPendingAutoGrantRewards(
  platformId: string,
  userId: string,
  userLevel: number
): Promise<PendingLevelRewardItem[]> {
  const config = await ensurePlatformLevelConfig(platformId);
  if (!config.isEnabled) return [];

  const definitions = (await getPlatformLevelDefinitions(platformId)).filter((d) => d.levelNumber <= userLevel);
  if (definitions.length === 0) return [];

  const claimRows = (await db
    .prepare(`
      SELECT level_number, reward_id
      FROM user_level_reward_claims
      WHERE platform_id = ? AND user_id = ?
    `)
    .all(platformId, userId)) as Array<{ level_number: number; reward_id: string }>;

  const claimedSet = new Set(claimRows.map((c) => `${c.level_number}:${c.reward_id}`));
  const pending: PendingLevelRewardItem[] = [];

  for (const def of definitions) {
    for (const reward of def.rewards) {
      if (reward.grantMode !== 'auto_grant') continue;
      if (claimedSet.has(`${def.levelNumber}:${reward.id}`)) continue;
      const val = await resolveRewardValue(platformId, reward);
      pending.push({
        levelNumber: def.levelNumber,
        reward,
        creditAmount: val.creditAmount,
        creditXp: val.creditXp,
        resolvedTitle: val.resolvedTitle,
      });
    }
  }

  return pending;
}

export async function countClaimableLevelRewards(
  platformId: string,
  userId: string,
  userLevel: number
): Promise<number> {
  const config = await ensurePlatformLevelConfig(platformId);
  if (!config.isEnabled) return 0;

  const definitions = (await getPlatformLevelDefinitions(platformId)).filter((d) => d.levelNumber <= userLevel);
  if (definitions.length === 0) return 0;

  const claimRows = (await db
    .prepare(`
      SELECT level_number, reward_id
      FROM user_level_reward_claims
      WHERE platform_id = ? AND user_id = ?
    `)
    .all(platformId, userId)) as Array<{ level_number: number; reward_id: string }>;

  const claimedSet = new Set(claimRows.map((c) => `${c.level_number}:${c.reward_id}`));
  let count = 0;

  for (const def of definitions) {
    for (const reward of def.rewards) {
      if (reward.grantMode !== 'manual_claim') continue;
      if (claimedSet.has(`${def.levelNumber}:${reward.id}`)) continue;
      count += 1;
    }
  }

  return count;
}

export async function recordLevelRewardClaim(params: {
  platformId: string;
  userId: string;
  levelNumber: number;
  rewardId: string;
  grantMode: LevelRewardGrantMode;
}): Promise<boolean> {
  const now = new Date().toISOString();
  const res = await db
    .prepare(`
      INSERT INTO user_level_reward_claims (
        platform_id, user_id, level_number, reward_id, grant_mode, claimed_at
      )
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (platform_id, user_id, level_number, reward_id) DO NOTHING
    `)
    .run(params.platformId, params.userId, params.levelNumber, params.rewardId, params.grantMode, now);
  return res.changes > 0;
}

export async function buildMilestonePassForUser(platformId: string, userId: string, totalXp: number) {
  const config = await ensurePlatformLevelConfig(platformId);
  const definitions = await getPlatformLevelDefinitions(platformId);
  const progress = await computeLevelStateForXp(platformId, totalXp, config, definitions);

  const claimRows = (await db
    .prepare(`
      SELECT level_number, reward_id, grant_mode, claimed_at
      FROM user_level_reward_claims
      WHERE platform_id = ? AND user_id = ?
    `)
    .all(platformId, userId)) as Array<{
    level_number: number;
    reward_id: string;
    grant_mode: string;
    claimed_at: string;
  }>;

  const claimsMap = new Map(
    claimRows.map((c) => [`${c.level_number}:${c.reward_id}`, { grantMode: c.grant_mode, claimedAt: c.claimed_at }])
  );

  // Build visible Milestone Pass levels: include all defined levels + fill gaps up to max(highest defined, currentLevel + 2, 10)
  const defsByLevel = new Map(definitions.map((d) => [d.levelNumber, d]));
  const highestDefined = definitions.length > 0 ? Math.max(...definitions.map((d) => d.levelNumber)) : 10;
  const maxPassLevel = Math.min(100, Math.max(highestDefined, progress.level + 2));
  const thresholdTable = buildLevelThresholdTable(config, definitions, maxPassLevel + 2);

  // Lookup active perks for resolving linked perk titles/rewards
  const perkRows = (await db
    .prepare(`SELECT id, title, reward, exp FROM perk_definitions WHERE platform_id = ?`)
    .all(platformId)) as Array<{ id: string; title: string; reward: number; exp: number }>;
  const perkMap = new Map(perkRows.map((p) => [p.id, p]));

  const nodes = [];
  for (let lvl = 1; lvl <= maxPassLevel; lvl += 1) {
    const def = defsByLevel.get(lvl);
    const xpRequired = thresholdTable.get(lvl) ?? 0;
    const isUnlocked = progress.level >= lvl;
    const rewards = (def?.rewards ?? []).map((r) => {
      const claim = claimsMap.get(`${lvl}:${r.id}`);
      const linkedPerk = r.type === 'perk' && r.perkId ? perkMap.get(r.perkId) : undefined;
      const status = claim
        ? r.grantMode === 'auto_grant'
          ? 'auto_granted'
          : 'claimed'
        : isUnlocked && r.grantMode === 'manual_claim'
          ? 'claimable'
          : isUnlocked && r.grantMode === 'auto_grant'
            ? 'auto_granted'
            : 'locked';
      return {
        ...r,
        linkedPerkTitle: linkedPerk?.title,
        linkedPerkReward: linkedPerk?.reward,
        linkedPerkExp: linkedPerk?.exp,
        status,
        claimedAt: claim?.claimedAt ?? null,
      };
    });

    const hasClaimable = rewards.some((r) => r.status === 'claimable');

    nodes.push({
      levelNumber: lvl,
      title: resolveLevelTitle(definitions, lvl),
      xpRequired,
      xpRequiredOverride: def?.xpRequiredOverride ?? null,
      isUnlocked,
      isCurrent: progress.level === lvl,
      hasClaimable,
      featureUnlocks: def?.featureUnlocks ?? [],
      rewards,
      rateBonuses: def?.rateBonuses ?? {},
    });
  }

  const activeBonuses = await getCumulativeLevelBonuses(platformId, progress.level);

  return {
    config,
    levelProgress: progress,
    activeBonuses,
    levels: nodes,
  };
}

export async function validateAndSavePlatformLevels(params: {
  platformId: string;
  staffId: string;
  config: {
    isEnabled?: unknown;
    curveBaseXp?: unknown;
    curveGrowthFactor?: unknown;
  };
  levels: unknown[];
}): Promise<
  | {
      config: PlatformLevelConfig;
      levels: Array<LevelDefinition & { xpRequired: number }>;
      usersRecomputed: number;
    }
  | { error: { code: string; message: string } }
> {
  const isEnabled = params.config.isEnabled !== undefined ? Boolean(params.config.isEnabled) : true;
  const curveBaseXp = Math.trunc(Number(params.config.curveBaseXp ?? 250));
  const curveGrowthFactor = Number(params.config.curveGrowthFactor ?? 1.35);

  if (!Number.isFinite(curveBaseXp) || curveBaseXp < 25 || curveBaseXp > 100000) {
    return { error: { code: 'INVALID_CURVE_BASE', message: 'Base XP must be between 25 and 100,000.' } };
  }
  if (!Number.isFinite(curveGrowthFactor) || curveGrowthFactor < 1 || curveGrowthFactor > 3) {
    return {
      error: {
        code: 'INVALID_CURVE_GROWTH',
        message: 'Difficulty growth factor must be between 1.00 and 3.00.',
      },
    };
  }

  if (!Array.isArray(params.levels)) {
    return { error: { code: 'INVALID_LEVELS', message: 'Levels array is required.' } };
  }

  const seenLevels = new Set<number>();
  const normalizedDefs: Array<{
    id: string;
    levelNumber: number;
    title: string;
    xpRequiredOverride: number | null;
    featureUnlocks: LevelFeatureUnlockRule[];
    rewards: LevelRewardDefinition[];
    rateBonuses: LevelRateBonuses;
  }> = [];

  for (const rawItem of params.levels) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const levelNumber = Math.trunc(Number(item.levelNumber));
    if (!Number.isFinite(levelNumber) || levelNumber < 1 || levelNumber > 100) {
      return {
        error: { code: 'INVALID_LEVEL_NUMBER', message: 'Each level must be an integer between 1 and 100.' },
      };
    }
    if (seenLevels.has(levelNumber)) {
      return {
        error: { code: 'DUPLICATE_LEVEL', message: `Duplicate definition for Level ${levelNumber}.` },
      };
    }
    seenLevels.add(levelNumber);

    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 60) : '';
    let xpRequiredOverride: number | null = null;
    if (
      levelNumber > 1 &&
      item.xpRequiredOverride !== null &&
      item.xpRequiredOverride !== undefined &&
      item.xpRequiredOverride !== ''
    ) {
      const parsedOverride = Math.trunc(Number(item.xpRequiredOverride));
      if (!Number.isFinite(parsedOverride) || parsedOverride < 25) {
        return {
          error: {
            code: 'INVALID_XP_OVERRIDE',
            message: `Custom XP threshold for Level ${levelNumber} must be at least 25 XP.`,
          },
        };
      }
      xpRequiredOverride = parsedOverride;
    }

    const rawUnlocks = Array.isArray(item.featureUnlocks) ? item.featureUnlocks : [];
    const featureUnlocks: LevelFeatureUnlockRule[] = [];
    for (const rawU of rawUnlocks) {
      if (!rawU || typeof rawU !== 'object') continue;
      const u = rawU as Record<string, unknown>;
      const featureKey = typeof u.featureKey === 'string' ? u.featureKey.trim().slice(0, 80) : '';
      if (!featureKey) continue;
      const lockedMode: LevelFeatureLockedMode = u.lockedMode === 'hidden' ? 'hidden' : 'disabled';
      const label = typeof u.label === 'string' && u.label.trim() ? u.label.trim().slice(0, 80) : undefined;
      featureUnlocks.push({ featureKey, lockedMode, ...(label ? { label } : {}) });
    }

    const rawRewards = Array.isArray(item.rewards) ? item.rewards : [];
    const rewards: LevelRewardDefinition[] = [];
    const seenRewardIds = new Set<string>();
    for (const rawR of rawRewards) {
      if (!rawR || typeof rawR !== 'object') continue;
      const r = rawR as Record<string, unknown>;
      const rType: LevelRewardType =
        r.type === 'xp'
          ? 'xp'
          : r.type === 'perk'
            ? 'perk'
            : r.type === 'drop'
              ? 'drop'
              : r.type === 'badge'
                ? 'badge'
                : 'currency';
      const grantMode: LevelRewardGrantMode =
        r.grantMode === 'auto_grant' ? 'auto_grant' : 'manual_claim';
      const amount = Math.max(0, Math.trunc(Number(r.amount ?? (rType === 'drop' || rType === 'badge' ? 1 : 0))));
      const perkId =
        rType === 'perk' && typeof r.perkId === 'string' && r.perkId.trim() ? r.perkId.trim() : undefined;
      const dropTableKey =
        rType === 'drop'
          ? typeof r.dropTableKey === 'string' && r.dropTableKey.trim()
            ? r.dropTableKey.trim().slice(0, 48)
            : 'default'
          : undefined;
      const badgeKey =
        rType === 'badge' && typeof r.badgeKey === 'string' && r.badgeKey.trim()
          ? r.badgeKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 48)
          : undefined;
      const rTitle =
        typeof r.title === 'string' && r.title.trim()
          ? r.title.trim().slice(0, 80)
          : rType === 'xp'
            ? `+${amount} Bonus XP`
            : rType === 'perk'
              ? 'Bonus Perk'
              : rType === 'drop'
                ? 'Mystery Chest'
                : rType === 'badge'
                  ? 'Profile Badge'
                  : `+P${amount} Level Reward`;
      let rid =
        typeof r.id === 'string' && r.id.trim()
          ? r.id.trim().slice(0, 64)
          : `rw_${crypto.randomBytes(4).toString('hex')}`;
      while (seenRewardIds.has(rid)) {
        rid = `rw_${crypto.randomBytes(4).toString('hex')}`;
      }
      seenRewardIds.add(rid);
      rewards.push({
        id: rid,
        type: rType,
        amount:
          rType === 'drop'
            ? Math.max(1, Math.min(5, amount || 1))
            : rType === 'badge'
              ? 1
              : Number.isFinite(amount)
                ? amount
                : 0,
        ...(perkId ? { perkId } : {}),
        ...(dropTableKey ? { dropTableKey } : {}),
        ...(badgeKey ? { badgeKey } : {}),
        title: rTitle,
        grantMode,
      });
    }

    const rawBonuses =
      item.rateBonuses && typeof item.rateBonuses === 'object'
        ? (item.rateBonuses as Record<string, unknown>)
        : {};
    const rateBonuses: LevelRateBonuses = {};
    const boostPctBonus = Math.max(0, Math.min(100, Math.trunc(Number(rawBonuses.boostPctBonus ?? 0))));
    const referralPctBonus = Math.max(0, Math.min(50, Math.trunc(Number(rawBonuses.referralPctBonus ?? 0))));
    const payoutMinDiscountPct = Math.max(
      0,
      Math.min(50, Math.trunc(Number(rawBonuses.payoutMinDiscountPct ?? 0)))
    );
    if (boostPctBonus > 0) rateBonuses.boostPctBonus = boostPctBonus;
    if (referralPctBonus > 0) rateBonuses.referralPctBonus = referralPctBonus;
    if (payoutMinDiscountPct > 0) rateBonuses.payoutMinDiscountPct = payoutMinDiscountPct;

    normalizedDefs.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
      levelNumber,
      title,
      xpRequiredOverride,
      featureUnlocks,
      rewards,
      rateBonuses,
    });
  }

  if (!seenLevels.has(1)) {
    normalizedDefs.unshift({
      id: crypto.randomUUID(),
      levelNumber: 1,
      title: 'Initiate',
      xpRequiredOverride: null,
      featureUnlocks: [],
      rewards: [],
      rateBonuses: {},
    });
  }

  normalizedDefs.sort((a, b) => a.levelNumber - b.levelNumber);
  const now = new Date().toISOString();

  await db.transaction(async () => {
    await db.prepare(`
      INSERT INTO platform_level_configs (
        platform_id, is_enabled, curve_base_xp, curve_growth_factor, updated_by, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(platform_id) DO UPDATE SET
        is_enabled = excluded.is_enabled,
        curve_base_xp = excluded.curve_base_xp,
        curve_growth_factor = excluded.curve_growth_factor,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(params.platformId, isEnabled ? 1 : 0, curveBaseXp, curveGrowthFactor, params.staffId, now);

    await db.prepare(`DELETE FROM platform_level_definitions WHERE platform_id = ?`).run(params.platformId);

    const insertDef = db.prepare(`
      INSERT INTO platform_level_definitions (
        id, platform_id, level_number, title, xp_required_override,
        feature_unlocks, rewards, rate_bonuses, updated_by, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const def of normalizedDefs) {
      await insertDef.run(
        def.id,
        params.platformId,
        def.levelNumber,
        def.title,
        def.xpRequiredOverride,
        JSON.stringify(def.featureUnlocks),
        JSON.stringify(def.rewards),
        JSON.stringify(def.rateBonuses),
        params.staffId,
        now
      );
    }
  });

  // Recompute stored levels for users on this platform to keep XP thresholds synced
  const savedConfig = await ensurePlatformLevelConfig(params.platformId);
  const savedDefs = await getPlatformLevelDefinitions(params.platformId);
  const platformUsers = (await db
    .prepare(`SELECT id, xp, level FROM platform_users WHERE platform_id = ?`)
    .all(params.platformId)) as Array<{ id: string; xp: number; level: number }>;

  let usersRecomputed = 0;
  const updateLevelStmt = db.prepare(`UPDATE platform_users SET level = ? WHERE platform_id = ? AND id = ?`);
  for (const u of platformUsers) {
    const computedLevel = (await computeLevelStateForXp(params.platformId, u.xp, savedConfig, savedDefs)).level;
    if (computedLevel !== u.level) {
      await updateLevelStmt.run(computedLevel, params.platformId, u.id);
      usersRecomputed += 1;
    }
  }

  const thresholds = buildLevelThresholdTable(savedConfig, savedDefs, 102);

  return {
    config: savedConfig,
    levels: savedDefs.map((d) => ({
      ...d,
      xpRequired: thresholds.get(d.levelNumber) ?? 0,
    })),
    usersRecomputed,
  };
}
