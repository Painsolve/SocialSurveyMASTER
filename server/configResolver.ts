import { db, DEFAULT_GLOBAL_CONFIG } from './db.ts';
import { getCumulativeLevelBonuses, getLevelFeatureGates } from './levels.ts';
import type {
  AnnotatedConfigField,
  ConfigValues,
  DisplaySettingsMap,
  PlatformRatesConfig,
  ResolvedBoost,
  ResolvedUserConfig,
  SocialEconomyConfig,
  SparseSocialEconomyConfig,
  UserOverridesPayload,
} from './types.ts';

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function asBool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    Intl.DateTimeFormat('en-GB', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export function normalizeSocialConfig(
  raw: SparseSocialEconomyConfig | Partial<SocialEconomyConfig> | undefined,
  base: SocialEconomyConfig = DEFAULT_GLOBAL_CONFIG.social
): SocialEconomyConfig {
  const c = raw?.cadences;
  const ceil = raw?.ceilings;
  const floors = ceil?.minPoolFloorsP;
  const clean = raw?.cleanSurveys;
  const comm = raw?.communitySurveys;
  const feed = raw?.activityFeed;
  const elig = raw?.eligibility;

  return {
    cadences: {
      timezone: isValidTimezone(c?.timezone) ? c.timezone.trim() : base.cadences.timezone,
      dailyResetHour: clampInt(c?.dailyResetHour, base.cadences.dailyResetHour, 0, 23),
      dailyResetMinute: clampInt(c?.dailyResetMinute, base.cadences.dailyResetMinute, 0, 59),
      weeklyResetDayOfWeek: clampInt(c?.weeklyResetDayOfWeek, base.cadences.weeklyResetDayOfWeek, 0, 6),
      weeklyResetHour: clampInt(c?.weeklyResetHour, base.cadences.weeklyResetHour, 0, 23),
      weeklyResetMinute: clampInt(c?.weeklyResetMinute, base.cadences.weeklyResetMinute, 0, 59),
      monthlyResetDayOfMonth: clampInt(c?.monthlyResetDayOfMonth, base.cadences.monthlyResetDayOfMonth, 1, 28),
      monthlyResetHour: clampInt(c?.monthlyResetHour, base.cadences.monthlyResetHour, 0, 23),
      monthlyResetMinute: clampInt(c?.monthlyResetMinute, base.cadences.monthlyResetMinute, 0, 59),
      friendStreakSettlementDayOfWeek: clampInt(
        c?.friendStreakSettlementDayOfWeek,
        base.cadences.friendStreakSettlementDayOfWeek,
        0,
        6
      ),
      friendStreakSettlementHour: clampInt(
        c?.friendStreakSettlementHour,
        base.cadences.friendStreakSettlementHour,
        0,
        23
      ),
      friendStreakSettlementMinute: clampInt(
        c?.friendStreakSettlementMinute,
        base.cadences.friendStreakSettlementMinute,
        0,
        59
      ),
      friendVaultSettlementDayOfWeek: clampInt(
        c?.friendVaultSettlementDayOfWeek,
        base.cadences.friendVaultSettlementDayOfWeek,
        0,
        6
      ),
      friendVaultSettlementHour: clampInt(
        c?.friendVaultSettlementHour,
        base.cadences.friendVaultSettlementHour,
        0,
        23
      ),
      friendVaultSettlementMinute: clampInt(
        c?.friendVaultSettlementMinute,
        base.cadences.friendVaultSettlementMinute,
        0,
        59
      ),
    },
    ceilings: {
      maxTotalBoostPct: clampInt(ceil?.maxTotalBoostPct, base.ceilings.maxTotalBoostPct, 0, 500),
      maxReferralBonusPct: clampInt(ceil?.maxReferralBonusPct, base.ceilings.maxReferralBonusPct, 0, 100),
      maxWeeklyPairBonusP: clampInt(ceil?.maxWeeklyPairBonusP, base.ceilings.maxWeeklyPairBonusP, 0, 1_000_000),
      maxDailyUserSocialBonusP: clampInt(
        ceil?.maxDailyUserSocialBonusP,
        base.ceilings.maxDailyUserSocialBonusP,
        0,
        1_000_000
      ),
      maxWeeklyUserSocialBonusP: clampInt(
        ceil?.maxWeeklyUserSocialBonusP,
        base.ceilings.maxWeeklyUserSocialBonusP,
        0,
        5_000_000
      ),
      minPoolFloorsP: {
        perks: clampInt(floors?.perks, base.ceilings.minPoolFloorsP.perks, 0, 100_000_000),
        booster: clampInt(floors?.booster, base.ceilings.minPoolFloorsP.booster, 0, 100_000_000),
        referrals: clampInt(floors?.referrals, base.ceilings.minPoolFloorsP.referrals, 0, 100_000_000),
        reserve: clampInt(floors?.reserve, base.ceilings.minPoolFloorsP.reserve, 0, 100_000_000),
      },
    },
    cleanSurveys: {
      excludeAdminAdjust: asBool(clean?.excludeAdminAdjust, base.cleanSurveys.excludeAdminAdjust),
      excludeCommunitySurveys: asBool(clean?.excludeCommunitySurveys, base.cleanSurveys.excludeCommunitySurveys),
      excludeScreenouts: asBool(clean?.excludeScreenouts, base.cleanSurveys.excludeScreenouts),
      excludeFailedQuality: asBool(clean?.excludeFailedQuality, base.cleanSurveys.excludeFailedQuality),
      subtractReversals: asBool(clean?.subtractReversals, base.cleanSurveys.subtractReversals),
      deductReversalsInCurrentWindow: asBool(
        clean?.deductReversalsInCurrentWindow,
        base.cleanSurveys.deductReversalsInCurrentWindow
      ),
      allowNegativeWindowScore: asBool(clean?.allowNegativeWindowScore, base.cleanSurveys.allowNegativeWindowScore),
      hideNegativeFromPublicLeaderboard: asBool(
        clean?.hideNegativeFromPublicLeaderboard,
        base.cleanSurveys.hideNegativeFromPublicLeaderboard
      ),
      includeReferralBonusInLeaderboard: asBool(
        clean?.includeReferralBonusInLeaderboard,
        base.cleanSurveys.includeReferralBonusInLeaderboard
      ),
      includeLevelRewardsInLeaderboard: asBool(
        clean?.includeLevelRewardsInLeaderboard,
        base.cleanSurveys.includeLevelRewardsInLeaderboard
      ),
      includePerkCreditsInLeaderboard: asBool(
        clean?.includePerkCreditsInLeaderboard,
        base.cleanSurveys.includePerkCreditsInLeaderboard
      ),
      minCleanSurveySeconds: clampInt(clean?.minCleanSurveySeconds, base.cleanSurveys.minCleanSurveySeconds, 0, 3600),
    },
    communitySurveys: {
      freeXp: clampInt(comm?.freeXp, base.communitySurveys.freeXp, 0, 500),
      paidBoostedXp: clampInt(comm?.paidBoostedXp, base.communitySurveys.paidBoostedXp, 0, 1000),
      dailyXpCap: clampInt(comm?.dailyXpCap, base.communitySurveys.dailyXpCap, 0, 10_000),
      weeklyXpCap: clampInt(comm?.weeklyXpCap, base.communitySurveys.weeklyXpCap, 0, 50_000),
      dailyCompletionXpCap: clampInt(comm?.dailyCompletionXpCap, base.communitySurveys.dailyCompletionXpCap, 0, 500),
      cooldownMinutes: clampInt(comm?.cooldownMinutes, base.communitySurveys.cooldownMinutes, 0, 1440),
      maxRewardedPerHostPerDay: clampInt(
        comm?.maxRewardedPerHostPerDay,
        base.communitySurveys.maxRewardedPerHostPerDay,
        0,
        100
      ),
      maxRewardedPerHostTotal: clampInt(
        comm?.maxRewardedPerHostTotal,
        base.communitySurveys.maxRewardedPerHostTotal,
        0,
        1000
      ),
      allowSubmitWhenCapped: asBool(comm?.allowSubmitWhenCapped, base.communitySurveys.allowSubmitWhenCapped),
      silentCapEnforcement: asBool(comm?.silentCapEnforcement, base.communitySurveys.silentCapEnforcement),
      excludeFromLeaderboards: asBool(comm?.excludeFromLeaderboards, base.communitySurveys.excludeFromLeaderboards),
      excludeFromGroupDrops: asBool(comm?.excludeFromGroupDrops, base.communitySurveys.excludeFromGroupDrops),
      freeHostQuotaPerWeek: clampInt(comm?.freeHostQuotaPerWeek, base.communitySurveys.freeHostQuotaPerWeek, 0, 100),
      paidHostMinSpendP: clampInt(comm?.paidHostMinSpendP, base.communitySurveys.paidHostMinSpendP, 0, 1_000_000),
      blockExternalUrls: asBool(comm?.blockExternalUrls, base.communitySurveys.blockExternalUrls),
      minHostLevel: clampInt(comm?.minHostLevel, base.communitySurveys.minHostLevel, 1, 100),
      boostRevenuePool:
        comm?.boostRevenuePool === 'perks' ||
        comm?.boostRevenuePool === 'reserve' ||
        comm?.boostRevenuePool === 'surveys'
          ? comm.boostRevenuePool
          : base.communitySurveys.boostRevenuePool,
      autoHideFlagThreshold: clampInt(
        comm?.autoHideFlagThreshold,
        base.communitySurveys.autoHideFlagThreshold,
        1,
        25
      ),
      maxQuestionsFree: clampInt(comm?.maxQuestionsFree, base.communitySurveys.maxQuestionsFree, 1, 50),
      maxQuestionsBoosted: clampInt(
        comm?.maxQuestionsBoosted,
        base.communitySurveys.maxQuestionsBoosted,
        1,
        50
      ),
      maxResponsesFree: clampInt(comm?.maxResponsesFree, base.communitySurveys.maxResponsesFree, 0, 5000),
      maxResponsesBoosted: clampInt(
        comm?.maxResponsesBoosted,
        base.communitySurveys.maxResponsesBoosted,
        0,
        5000
      ),
    },
    activityFeed: {
      enabled: asBool(feed?.enabled, base.activityFeed.enabled),
      minPayoutEventP: clampInt(feed?.minPayoutEventP, base.activityFeed.minPayoutEventP, 0, 1_000_000),
      minArenaWinStreak: clampInt(feed?.minArenaWinStreak, base.activityFeed.minArenaWinStreak, 1, 100),
      minCleanSurveyMilestone: clampInt(
        feed?.minCleanSurveyMilestone,
        base.activityFeed.minCleanSurveyMilestone,
        1,
        1000
      ),
      delaySeconds: clampInt(feed?.delaySeconds, base.activityFeed.delaySeconds, 0, 86_400),
      maxItems: clampInt(feed?.maxItems, base.activityFeed.maxItems, 5, 200),
      handleDisplayMode:
        feed?.handleDisplayMode === 'public_username' || feed?.handleDisplayMode === 'masked'
          ? feed.handleDisplayMode
          : base.activityFeed.handleDisplayMode,
      emptyStateMode:
        feed?.emptyStateMode === 'prompt' || feed?.emptyStateMode === 'hide'
          ? feed.emptyStateMode
          : base.activityFeed.emptyStateMode,
      includeSoloInArenaStreak: asBool(
        feed?.includeSoloInArenaStreak,
        base.activityFeed.includeSoloInArenaStreak
      ),
      includePodiumWins: asBool(feed?.includePodiumWins, base.activityFeed.includePodiumWins),
      includeGroupDrops: asBool(feed?.includeGroupDrops, base.activityFeed.includeGroupDrops),
      includeFriendVaults: asBool(feed?.includeFriendVaults, base.activityFeed.includeFriendVaults),
    },
    eligibility: {
      disqualifyBlocked: asBool(elig?.disqualifyBlocked, base.eligibility.disqualifyBlocked),
      disqualifyPendingReview: asBool(elig?.disqualifyPendingReview, base.eligibility.disqualifyPendingReview),
      disqualifyWatchlist: asBool(elig?.disqualifyWatchlist, base.eligibility.disqualifyWatchlist),
      disqualifyApprovedHold: asBool(elig?.disqualifyApprovedHold, base.eligibility.disqualifyApprovedHold),
    },
    leaderboard: normalizeLeaderboardConfig(raw?.leaderboard, base.leaderboard),
    drops: normalizeDropsConfig(raw?.drops, base.drops),
    groupDrops: {
      enabled: asBool(raw?.groupDrops?.enabled, base.groupDrops.enabled),
      targetCleanSurveys: clampInt(
        raw?.groupDrops?.targetCleanSurveys,
        base.groupDrops.targetCleanSurveys,
        5,
        10_000
      ),
      boostPct: clampInt(raw?.groupDrops?.boostPct, base.groupDrops.boostPct, 0, 100),
      boostDurationHours: clampInt(
        raw?.groupDrops?.boostDurationHours,
        base.groupDrops.boostDurationHours,
        1,
        168
      ),
      eligibleMode:
        raw?.groupDrops?.eligibleMode === 'all_eligible' ||
        raw?.groupDrops?.eligibleMode === 'contributors_only'
          ? raw.groupDrops.eligibleMode
          : base.groupDrops.eligibleMode,
      minUserContributions: clampInt(
        raw?.groupDrops?.minUserContributions,
        base.groupDrops.minUserContributions,
        1,
        50
      ),
      bonusChestTableKey:
        typeof raw?.groupDrops?.bonusChestTableKey === 'string' &&
        raw.groupDrops.bonusChestTableKey.trim()
          ? raw.groupDrops.bonusChestTableKey
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9_-]/g, '')
              .slice(0, 48)
          : raw?.groupDrops?.bonusChestTableKey === null
            ? null
            : base.groupDrops.bonusChestTableKey,
      bonusChestCount: clampInt(
        raw?.groupDrops?.bonusChestCount,
        base.groupDrops.bonusChestCount,
        0,
        3
      ),
      cooldownHoursAfterBoost: clampInt(
        raw?.groupDrops?.cooldownHoursAfterBoost,
        base.groupDrops.cooldownHoursAfterBoost,
        0,
        168
      ),
    },
    friends: {
      enabled: asBool(raw?.friends?.enabled, base.friends.enabled),
      maxActiveFriends: clampInt(raw?.friends?.maxActiveFriends, base.friends.maxActiveFriends, 1, 500),
      maxPendingOutgoing: clampInt(raw?.friends?.maxPendingOutgoing, base.friends.maxPendingOutgoing, 1, 100),
      inviteLinkEnabled: asBool(raw?.friends?.inviteLinkEnabled, base.friends.inviteLinkEnabled),
      inviteLinkDefaultMaxUses: clampInt(
        raw?.friends?.inviteLinkDefaultMaxUses,
        base.friends.inviteLinkDefaultMaxUses,
        1,
        100
      ),
      inviteLinkExpiresHours: clampInt(
        raw?.friends?.inviteLinkExpiresHours,
        base.friends.inviteLinkExpiresHours,
        1,
        24 * 90
      ),
      declineCooldownHours: clampInt(
        raw?.friends?.declineCooldownHours,
        base.friends.declineCooldownHours,
        0,
        24 * 30
      ),
      maxRequestsPerDay: clampInt(raw?.friends?.maxRequestsPerDay, base.friends.maxRequestsPerDay, 1, 100),
    },
    friendStreaks: {
      enabled: asBool(raw?.friendStreaks?.enabled, base.friendStreaks.enabled),
      requireReferralLink: asBool(
        raw?.friendStreaks?.requireReferralLink,
        base.friendStreaks.requireReferralLink
      ),
      minSurveysPerUserPerWeek: clampInt(
        raw?.friendStreaks?.minSurveysPerUserPerWeek,
        base.friendStreaks.minSurveysPerUserPerWeek,
        1,
        100
      ),
      bonusPerUserP: clampInt(raw?.friendStreaks?.bonusPerUserP, base.friendStreaks.bonusPerUserP, 0, 100_000),
      bonusPerUserXp: clampInt(raw?.friendStreaks?.bonusPerUserXp, base.friendStreaks.bonusPerUserXp, 0, 100_000),
      fundingPool:
        raw?.friendStreaks?.fundingPool === 'referrals' ||
        raw?.friendStreaks?.fundingPool === 'perks' ||
        raw?.friendStreaks?.fundingPool === 'reserve'
          ? raw.friendStreaks.fundingPool
          : base.friendStreaks.fundingPool,
      badgeKey:
        typeof raw?.friendStreaks?.badgeKey === 'string' && raw.friendStreaks.badgeKey.trim()
          ? raw.friendStreaks.badgeKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 48)
          : raw?.friendStreaks?.badgeKey === null
            ? null
            : base.friendStreaks.badgeKey,
      autoSettle: asBool(raw?.friendStreaks?.autoSettle, base.friendStreaks.autoSettle),
      resetStreakOnSkip: asBool(
        raw?.friendStreaks?.resetStreakOnSkip,
        base.friendStreaks.resetStreakOnSkip
      ),
      streakMultiplierTiers: Array.isArray(raw?.friendStreaks?.streakMultiplierTiers)
        ? raw.friendStreaks.streakMultiplierTiers
            .map((t) => ({
              minWeek: clampInt(t?.minWeek, 1, 1, 520),
              bonusMultiplierPct: clampInt(t?.bonusMultiplierPct, 100, 100, 500),
            }))
            .sort((a, b) => a.minWeek - b.minWeek)
            .slice(0, 10)
        : base.friendStreaks.streakMultiplierTiers,
      replaceSignupBonus: asBool(
        raw?.friendStreaks?.replaceSignupBonus,
        base.friendStreaks.replaceSignupBonus
      ),
    },
    friendVaults: {
      enabled: asBool(raw?.friendVaults?.enabled, base.friendVaults.enabled),
      minMembers: clampInt(raw?.friendVaults?.minMembers, base.friendVaults.minMembers, 2, 4),
      maxMembers: Math.max(
        clampInt(raw?.friendVaults?.minMembers, base.friendVaults.minMembers, 2, 4),
        clampInt(raw?.friendVaults?.maxMembers, base.friendVaults.maxMembers, 2, 4)
      ),
      maxActiveVaultsPerOwner: clampInt(
        raw?.friendVaults?.maxActiveVaultsPerOwner,
        base.friendVaults.maxActiveVaultsPerOwner,
        0,
        50
      ),
      maxTotalVaultMemberships: clampInt(
        raw?.friendVaults?.maxTotalVaultMemberships,
        base.friendVaults.maxTotalVaultMemberships,
        0,
        50
      ),
      allowMultipleVaultsTogether: asBool(
        raw?.friendVaults?.allowMultipleVaultsTogether,
        base.friendVaults.allowMultipleVaultsTogether
      ),
      maxSharedVaultsPerPair: clampInt(
        raw?.friendVaults?.maxSharedVaultsPerPair,
        base.friendVaults.maxSharedVaultsPerPair,
        1,
        25
      ),
      minSurveysPerMemberPerWeek: clampInt(
        raw?.friendVaults?.minSurveysPerMemberPerWeek,
        base.friendVaults.minSurveysPerMemberPerWeek,
        1,
        100
      ),
      baseVaultBonusP: clampInt(raw?.friendVaults?.baseVaultBonusP, base.friendVaults.baseVaultBonusP, 0, 100_000),
      baseVaultBonusXp: clampInt(
        raw?.friendVaults?.baseVaultBonusXp,
        base.friendVaults.baseVaultBonusXp,
        0,
        100_000
      ),
      perExtraMemberBonusP: clampInt(
        raw?.friendVaults?.perExtraMemberBonusP,
        base.friendVaults.perExtraMemberBonusP,
        0,
        100_000
      ),
      boostPctReward: clampInt(raw?.friendVaults?.boostPctReward, base.friendVaults.boostPctReward, 0, 100),
      boostDurationHours: clampInt(
        raw?.friendVaults?.boostDurationHours,
        base.friendVaults.boostDurationHours,
        1,
        168
      ),
      dropTableKey:
        typeof raw?.friendVaults?.dropTableKey === 'string' && raw.friendVaults.dropTableKey.trim()
          ? raw.friendVaults.dropTableKey.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48)
          : raw?.friendVaults?.dropTableKey === null
            ? null
            : base.friendVaults.dropTableKey,
      badgeKey:
        typeof raw?.friendVaults?.badgeKey === 'string' && raw.friendVaults.badgeKey.trim()
          ? raw.friendVaults.badgeKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 48)
          : raw?.friendVaults?.badgeKey === null
            ? null
            : base.friendVaults.badgeKey,
      fundingPool:
        raw?.friendVaults?.fundingPool === 'perks' ||
        raw?.friendVaults?.fundingPool === 'referrals' ||
        raw?.friendVaults?.fundingPool === 'reserve'
          ? raw.friendVaults.fundingPool
          : base.friendVaults.fundingPool,
      requireAllMembersClean: asBool(
        raw?.friendVaults?.requireAllMembersClean,
        base.friendVaults.requireAllMembersClean
      ),
      autoSettle: asBool(raw?.friendVaults?.autoSettle, base.friendVaults.autoSettle),
    },
    nudges: {
      enabled: asBool(raw?.nudges?.enabled, base.nudges.enabled),
      maxVisiblePerSession: clampInt(raw?.nudges?.maxVisiblePerSession, base.nudges.maxVisiblePerSession, 1, 5),
      snoozeHoursDefault: clampInt(raw?.nudges?.snoozeHoursDefault, base.nudges.snoozeHoursDefault, 1, 168),
      showStreakNudge: asBool(raw?.nudges?.showStreakNudge, base.nudges.showStreakNudge),
      showVaultNudge: asBool(raw?.nudges?.showVaultNudge, base.nudges.showVaultNudge),
      nearUnlockSurveysRemaining: clampInt(
        raw?.nudges?.nearUnlockSurveysRemaining,
        base.nudges.nearUnlockSurveysRemaining,
        1,
        25
      ),
    },
  };
}

function normalizeDropsConfig(
  raw: SparseSocialEconomyConfig['drops'] | Partial<SocialEconomyConfig['drops']> | undefined,
  base: SocialEconomyConfig['drops']
): SocialEconomyConfig['drops'] {
  const validPools = ['perks', 'reserve'] as const;
  const fundingPool =
    raw?.fundingPool && validPools.includes(raw.fundingPool) ? raw.fundingPool : base.fundingPool;
  const validModes = ['pay_full_then_pause', 'reroll_non_cash', 'partial_or_zero'] as const;
  const floorFallbackMode =
    raw?.floorFallbackMode && validModes.includes(raw.floorFallbackMode)
      ? raw.floorFallbackMode
      : base.floorFallbackMode;

  const validRewardTypes = [
    'bonus_p',
    'bonus_xp',
    'boost_24h',
    'fee_free_payout_voucher',
    'streak_shield',
    'arena_ticket',
  ] as const;
  const validRarities = ['common', 'uncommon', 'rare', 'epic'] as const;

  const normalizeEntries = (rawList: unknown, fallbackEntries: SocialEconomyConfig['drops']['entries']) => {
    if (!Array.isArray(rawList)) return fallbackEntries;
    const seenKeys = new Set<string>();
    return rawList
      .map((item, idx) => {
        if (!item || typeof item !== 'object') return null;
        const obj = item as Record<string, unknown>;
        const rawKey = typeof obj.key === 'string' ? obj.key.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') : '';
        let key = (rawKey || `drop_${idx + 1}`).slice(0, 48);
        while (seenKeys.has(key)) {
          key = `${key.slice(0, 43)}_${idx + 1}`;
        }
        seenKeys.add(key);

        const rewardType = validRewardTypes.includes(obj.rewardType as (typeof validRewardTypes)[number])
          ? (obj.rewardType as (typeof validRewardTypes)[number])
          : 'bonus_xp';
        const rarity = validRarities.includes(obj.rarity as (typeof validRarities)[number])
          ? (obj.rarity as (typeof validRarities)[number])
          : 'common';
        const label =
          typeof obj.label === 'string' && obj.label.trim()
            ? obj.label.trim().slice(0, 60)
            : key;
        const value = clampInt(obj.value, 1, 0, 1_000_000);
        const weight = clampInt(obj.weight, 0, 0, 100_000);
        const durationHours =
          rewardType === 'boost_24h' ? clampInt(obj.durationHours, 24, 1, 168) : undefined;

        const bonusRewards = Array.isArray(obj.bonusRewards)
          ? obj.bonusRewards
              .map((br) => {
                if (!br || typeof br !== 'object') return null;
                const bObj = br as Record<string, unknown>;
                const bType = validRewardTypes.includes(bObj.rewardType as (typeof validRewardTypes)[number])
                  ? (bObj.rewardType as (typeof validRewardTypes)[number])
                  : null;
                if (!bType) return null;
                const bVal = clampInt(bObj.value, 1, 0, 1_000_000);
                const bDur = bType === 'boost_24h' ? clampInt(bObj.durationHours, 24, 1, 168) : undefined;
                const bLabel =
                  typeof bObj.label === 'string' && bObj.label.trim()
                    ? bObj.label.trim().slice(0, 60)
                    : undefined;
                return {
                  rewardType: bType,
                  value: bVal,
                  ...(bDur !== undefined ? { durationHours: bDur } : {}),
                  ...(bLabel ? { label: bLabel } : {}),
                };
              })
              .filter((x): x is NonNullable<typeof x> => Boolean(x))
              .slice(0, 5)
          : undefined;

        return {
          key,
          label,
          rewardType,
          value,
          ...(durationHours !== undefined ? { durationHours } : {}),
          ...(bonusRewards && bonusRewards.length > 0 ? { bonusRewards } : {}),
          weight,
          rarity,
          enabled: asBool(obj.enabled, true),
          announceInFeed: asBool(obj.announceInFeed, false),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .slice(0, 40);
  };

  let entries = normalizeEntries(raw?.entries, base.entries);
  let tables: NonNullable<SocialEconomyConfig['drops']['tables']>;

  if (Array.isArray(raw?.tables) && raw.tables.length > 0) {
    const seenTableKeys = new Set<string>();
    tables = raw.tables
      .map((t, idx) => {
        if (!t || typeof t !== 'object') return null;
        const tObj = t as unknown as Record<string, unknown>;
        const rawTKey = typeof tObj.key === 'string' ? tObj.key.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') : '';
        let tKey = (rawTKey || `table_${idx + 1}`).slice(0, 48);
        while (seenTableKeys.has(tKey)) {
          tKey = `${tKey.slice(0, 43)}_${idx + 1}`;
        }
        seenTableKeys.add(tKey);

        const tLabel =
          typeof tObj.label === 'string' && tObj.label.trim()
            ? tObj.label.trim().slice(0, 60)
            : tKey === 'default'
              ? 'Mystery Chest'
              : tKey;
        const description =
          typeof tObj.description === 'string' && tObj.description.trim()
            ? tObj.description.trim().slice(0, 180)
            : undefined;
        const tPool =
          tObj.fundingPool && validPools.includes(tObj.fundingPool as (typeof validPools)[number])
            ? (tObj.fundingPool as 'perks' | 'reserve')
            : undefined;
        const tEntries = normalizeEntries(tObj.entries, tKey === 'default' ? entries : []);

        return {
          key: tKey,
          label: tLabel,
          ...(description ? { description } : {}),
          enabled: asBool(tObj.enabled, true),
          ...(tPool ? { fundingPool: tPool } : {}),
          entries: tEntries,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .slice(0, 20);

    const defTable = tables.find((t) => t.key === 'default');
    if (defTable) {
      entries = defTable.entries;
    } else if (tables.length > 0) {
      tables.unshift({
        key: 'default',
        label: 'Mystery Chest',
        description: 'Balanced mix of bonus points, XP, boosts, and rare items.',
        enabled: true,
        entries,
      });
    }
  } else if (Array.isArray(raw?.entries)) {
    // Legacy config saved with only top-level entries
    tables = [
      {
        key: 'default',
        label: 'Mystery Chest',
        description: 'Balanced mix of bonus points, XP, boosts, and rare items.',
        enabled: true,
        entries,
      },
    ];
  } else {
    tables =
      base.tables && base.tables.length > 0
        ? base.tables
        : [
            {
              key: 'default',
              label: 'Mystery Chest',
              description: 'Balanced mix of bonus points, XP, boosts, and rare items.',
              enabled: true,
              entries,
            },
          ];
  }

  return {
    enabled: asBool(raw?.enabled, base.enabled),
    fundingPool,
    floorFallbackMode,
    fallbackXp: clampInt(raw?.fallbackXp, base.fallbackXp, 0, 10_000),
    maxDropsPerUserPerDay: clampInt(raw?.maxDropsPerUserPerDay, base.maxDropsPerUserPerDay, 1, 100),
    maxDropsPerUserPerWeek: clampInt(raw?.maxDropsPerUserPerWeek, base.maxDropsPerUserPerWeek, 1, 500),
    emitToActivityFeed: asBool(raw?.emitToActivityFeed, base.emitToActivityFeed),
    minFeedPayoutP: clampInt(raw?.minFeedPayoutP, base.minFeedPayoutP, 0, 1_000_000),
    entries,
    tables,
  };
}

function normalizePrizeBrackets(
  raw: unknown,
  fallback: SocialEconomyConfig['leaderboard']['periods']['weekly']['prizes']
) {
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const rankFrom = clampInt(obj.rankFrom, 1, 1, 100);
      const rankTo = clampInt(obj.rankTo, rankFrom, rankFrom, 100);
      const prizeP = clampInt(obj.prizeP, 0, 0, 1_000_000);
      const prizeXp = clampInt(obj.prizeXp, 0, 0, 100_000);
      const dropCount = clampInt(obj.dropCount, 0, 0, 5);
      const dropTableKeyRaw =
        typeof obj.dropTableKey === 'string' && obj.dropTableKey.trim()
          ? obj.dropTableKey.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48)
          : undefined;
      const dropTableKey = dropCount > 0 ? dropTableKeyRaw || 'default' : undefined;
      const badgeKey =
        typeof obj.badgeKey === 'string' && obj.badgeKey.trim()
          ? obj.badgeKey.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40)
          : undefined;
      return {
        rankFrom,
        rankTo,
        prizeP,
        prizeXp,
        ...(dropCount > 0 ? { dropCount, dropTableKey } : {}),
        ...(badgeKey ? { badgeKey } : {}),
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => a.rankFrom - b.rankFrom || a.rankTo - b.rankTo)
    .slice(0, 20);
  return cleaned;
}

function normalizeLeaderboardConfig(
  raw: SparseSocialEconomyConfig['leaderboard'] | Partial<SocialEconomyConfig['leaderboard']> | undefined,
  base: SocialEconomyConfig['leaderboard']
): SocialEconomyConfig['leaderboard'] {
  const validPeriods = ['daily', 'weekly', 'monthly', 'all_time'] as const;
  const defaultPeriod =
    raw?.defaultPeriod && validPeriods.includes(raw.defaultPeriod) ? raw.defaultPeriod : base.defaultPeriod;
  const fundingPool =
    raw?.fundingPool === 'perks' || raw?.fundingPool === 'reserve' ? raw.fundingPool : base.fundingPool;

  const normalizePeriod = (pKey: 'daily' | 'weekly' | 'monthly') => {
    const pRaw = raw?.periods?.[pKey];
    const pBase = base.periods[pKey];
    return {
      enabled: asBool(pRaw?.enabled, pBase.enabled),
      minNetSurveys: clampInt(pRaw?.minNetSurveys, pBase.minNetSurveys, 0, 10_000),
      minNetEarningsP: clampInt(pRaw?.minNetEarningsP, pBase.minNetEarningsP, 0, 10_000_000),
      prizes: normalizePrizeBrackets(pRaw?.prizes, pBase.prizes),
    };
  };

  return {
    defaultPeriod,
    fundingPool,
    autoSettlePodiumPrizes: asBool(raw?.autoSettlePodiumPrizes, base.autoSettlePodiumPrizes),
    maxEntries: clampInt(raw?.maxEntries, base.maxEntries, 5, 200),
    allTimeEnabled: asBool(raw?.allTimeEnabled, base.allTimeEnabled),
    periods: {
      daily: normalizePeriod('daily'),
      weekly: normalizePeriod('weekly'),
      monthly: normalizePeriod('monthly'),
    },
  };
}

export interface SparsePlatformRates {
  defaultBoostPct?: number;
  boostSchedule?: PlatformRatesConfig['boostSchedule'];
  referralPct?: number;
  payoutMinimums?: Partial<PlatformRatesConfig['payoutMinimums']>;
  thirdPartyXp?: {
    successXp?: number;
    screenoutXp?: number;
    providers?: NonNullable<PlatformRatesConfig['thirdPartyXp']>['providers'];
  };
}

export interface SparsePlatformConfigs {
  features: DisplaySettingsMap;
  rates: SparsePlatformRates;
  social: SparseSocialEconomyConfig;
}

export async function getGlobalConfigs(): Promise<ConfigValues> {
  const rows = (await db.prepare(`SELECT key, value FROM global_configs`).all()) as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const storedFeatures = safeJsonParse<DisplaySettingsMap>(map.get('features'), DEFAULT_GLOBAL_CONFIG.features);
  const storedRates = safeJsonParse<Partial<PlatformRatesConfig>>(map.get('rates'), DEFAULT_GLOBAL_CONFIG.rates);
  const storedSocial = safeJsonParse<SparseSocialEconomyConfig>(map.get('social'), DEFAULT_GLOBAL_CONFIG.social);
  const defaultThirdPartyXp = DEFAULT_GLOBAL_CONFIG.rates.thirdPartyXp ?? { successXp: 25, screenoutXp: 5 };
  return {
    features: {
      ...DEFAULT_GLOBAL_CONFIG.features,
      ...storedFeatures,
    },
    rates: {
      ...DEFAULT_GLOBAL_CONFIG.rates,
      ...storedRates,
      payoutMinimums: {
        ...DEFAULT_GLOBAL_CONFIG.rates.payoutMinimums,
        ...(storedRates.payoutMinimums ?? {}),
      },
      thirdPartyXp: {
        successXp:
          storedRates.thirdPartyXp?.successXp !== undefined && Number.isFinite(Number(storedRates.thirdPartyXp.successXp))
            ? Math.max(0, Math.round(Number(storedRates.thirdPartyXp.successXp)))
            : defaultThirdPartyXp.successXp,
        screenoutXp:
          storedRates.thirdPartyXp?.screenoutXp !== undefined && Number.isFinite(Number(storedRates.thirdPartyXp.screenoutXp))
            ? Math.max(0, Math.round(Number(storedRates.thirdPartyXp.screenoutXp)))
            : defaultThirdPartyXp.screenoutXp,
        ...(storedRates.thirdPartyXp?.providers && typeof storedRates.thirdPartyXp.providers === 'object'
          ? { providers: storedRates.thirdPartyXp.providers }
          : {}),
      },
    },
    social: normalizeSocialConfig(storedSocial, DEFAULT_GLOBAL_CONFIG.social),
  };
}

export async function getPlatformConfigs(platformId: string): Promise<SparsePlatformConfigs> {
  const rows = (await db
    .prepare(`SELECT key, value FROM platform_configs WHERE platform_id = ?`)
    .all(platformId)) as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    features: map.has('features') ? safeJsonParse<DisplaySettingsMap>(map.get('features'), {}) : {},
    rates: map.has('rates') ? safeJsonParse<SparsePlatformRates>(map.get('rates'), {}) : {},
    social: map.has('social') ? safeJsonParse<SparseSocialEconomyConfig>(map.get('social'), {}) : {},
  };
}

export async function getAdminPlatformConfigSnapshot(platformId: string) {
  const globalCfg = await getGlobalConfigs();
  const sparse = await getPlatformConfigs(platformId);

  const allFeatureKeys = new Set<string>([
    ...Object.keys(globalCfg.features),
    ...Object.keys(sparse.features),
  ]);

  const effectiveFeatures: DisplaySettingsMap = {};
  const featureSources: Record<string, 'global' | 'platform'> = {};

  for (const key of allFeatureKeys) {
    const pVal = sparse.features[key];
    const gVal = globalCfg.features[key] ?? { type: 'display' };
    effectiveFeatures[key] = pVal ?? gVal;
    featureSources[key] = pVal ? 'platform' : 'global';
  }

  const global3pXp = globalCfg.rates.thirdPartyXp ?? { successXp: 25, screenoutXp: 5 };
  const effectiveRates: PlatformRatesConfig = {
    defaultBoostPct: sparse.rates.defaultBoostPct ?? globalCfg.rates.defaultBoostPct,
    boostSchedule:
      sparse.rates.boostSchedule !== undefined ? sparse.rates.boostSchedule : globalCfg.rates.boostSchedule,
    referralPct: sparse.rates.referralPct ?? globalCfg.rates.referralPct,
    payoutMinimums: {
      paypal: sparse.rates.payoutMinimums?.paypal ?? globalCfg.rates.payoutMinimums.paypal,
      bank: sparse.rates.payoutMinimums?.bank ?? globalCfg.rates.payoutMinimums.bank,
      crypto: sparse.rates.payoutMinimums?.crypto ?? globalCfg.rates.payoutMinimums.crypto,
    },
    thirdPartyXp: {
      successXp:
        sparse.rates.thirdPartyXp?.successXp !== undefined && Number.isFinite(Number(sparse.rates.thirdPartyXp.successXp))
          ? Math.max(0, Math.round(Number(sparse.rates.thirdPartyXp.successXp)))
          : global3pXp.successXp,
      screenoutXp:
        sparse.rates.thirdPartyXp?.screenoutXp !== undefined && Number.isFinite(Number(sparse.rates.thirdPartyXp.screenoutXp))
          ? Math.max(0, Math.round(Number(sparse.rates.thirdPartyXp.screenoutXp)))
          : global3pXp.screenoutXp,
      ...(global3pXp.providers || sparse.rates.thirdPartyXp?.providers
        ? {
            providers: {
              ...(global3pXp.providers ?? {}),
              ...(sparse.rates.thirdPartyXp?.providers ?? {}),
            },
          }
        : {}),
    },
  };

  const effectiveSocial = normalizeSocialConfig(sparse.social, globalCfg.social);

  const rateSources = {
    defaultBoostPct: sparse.rates.defaultBoostPct !== undefined ? 'platform' : 'global',
    boostSchedule: sparse.rates.boostSchedule !== undefined ? 'platform' : 'global',
    referralPct: sparse.rates.referralPct !== undefined ? 'platform' : 'global',
    payoutMinimums: sparse.rates.payoutMinimums !== undefined ? 'platform' : 'global',
    thirdPartyXp: sparse.rates.thirdPartyXp !== undefined ? 'platform' : 'global',
  } as const;

  const socialSources = {
    cadences: sparse.social.cadences !== undefined ? 'platform' : 'global',
    ceilings: sparse.social.ceilings !== undefined ? 'platform' : 'global',
    cleanSurveys: sparse.social.cleanSurveys !== undefined ? 'platform' : 'global',
    communitySurveys: sparse.social.communitySurveys !== undefined ? 'platform' : 'global',
    activityFeed: sparse.social.activityFeed !== undefined ? 'platform' : 'global',
    eligibility: sparse.social.eligibility !== undefined ? 'platform' : 'global',
    leaderboard: sparse.social.leaderboard !== undefined ? 'platform' : 'global',
    drops: sparse.social.drops !== undefined ? 'platform' : 'global',
    groupDrops: sparse.social.groupDrops !== undefined ? 'platform' : 'global',
    friends: sparse.social.friends !== undefined ? 'platform' : 'global',
    friendStreaks: sparse.social.friendStreaks !== undefined ? 'platform' : 'global',
    friendVaults: sparse.social.friendVaults !== undefined ? 'platform' : 'global',
    nudges: sparse.social.nudges !== undefined ? 'platform' : 'global',
  } as const;

  return {
    global: globalCfg,
    platformOverrides: sparse,
    effectivePlatform: {
      features: effectiveFeatures,
      rates: effectiveRates,
      social: effectiveSocial,
      featureSources,
      rateSources,
      socialSources,
    },
  };
}

export async function getUserOverrides(platformId: string, userId: string): Promise<{
  overrides: UserOverridesPayload;
  reason: string;
  expiresAt: string | null;
  updatedAt: string | null;
}> {
  const row = (await db
    .prepare(`SELECT overrides, reason, expires_at, updated_at FROM user_overrides WHERE platform_id = ? AND user_id = ?`)
    .get(platformId, userId)) as { overrides: string; reason: string; expires_at: string | null; updated_at: string } | undefined;

  if (!row) {
    return { overrides: {}, reason: '', expiresAt: null, updatedAt: null };
  }

  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return { overrides: {}, reason: row.reason, expiresAt: row.expires_at, updatedAt: row.updated_at };
  }

  return {
    overrides: safeJsonParse<UserOverridesPayload>(row.overrides, {}),
    reason: row.reason,
    expiresAt: row.expires_at,
    updatedAt: row.updated_at,
  };
}

function evaluateBoost(
  rates: PlatformRatesConfig,
  userLevel: number,
  layer: 'global' | 'platform'
): { pct: number; label: string; source: 'global' | 'platform' | 'platform_schedule' } {
  const schedule = rates.boostSchedule;
  const nowDay = new Date().getUTCDay();
  const scheduleMatchesDay =
    schedule && (schedule.dayOfWeek === undefined || schedule.dayOfWeek === null || schedule.dayOfWeek === nowDay);
  const meetsLevel = !schedule?.minLevel || userLevel >= schedule.minLevel;

  if (schedule?.enabled && scheduleMatchesDay && meetsLevel && schedule.pct > rates.defaultBoostPct) {
    return {
      pct: schedule.pct,
      label: schedule.label || `${schedule.pct}% PROMO BOOST`,
      source: layer === 'platform' ? 'platform_schedule' : 'global',
    };
  }

  return {
    pct: rates.defaultBoostPct ?? 0,
    label: rates.defaultBoostPct > 0 ? `${rates.defaultBoostPct}% BOOST` : 'NO ACTIVE BOOST',
    source: layer,
  };
}

export async function resolveConfigForUser(platformId: string, userId: string | null, userLevel = 1): Promise<{
  effective: ResolvedUserConfig;
  annotated: {
    boostPct: AnnotatedConfigField<number>;
    referralPct: AnnotatedConfigField<number>;
    payoutMinimums: AnnotatedConfigField<{ paypal: number; bank: number; crypto: number }>;
    displaySettings: Record<string, AnnotatedConfigField<DisplaySettingsMap[string]>>;
  };
  rawOverrides: UserOverridesPayload;
}> {
  const snapshot = await getAdminPlatformConfigSnapshot(platformId);
  const globalCfg = snapshot.global;
  const sparsePlatform = snapshot.platformOverrides;
  const effectivePlatform = snapshot.effectivePlatform;

  const levelGates = await getLevelFeatureGates(platformId);
  const levelBonuses = await getCumulativeLevelBonuses(platformId, userLevel);

  const userOverrideRecord = userId
    ? await getUserOverrides(platformId, userId)
    : { overrides: {} as UserOverridesPayload };
  const overrides = userOverrideRecord.overrides;

  // 1. Boost resolution (Global -> Sparse Platform -> Level Bonuses -> User Override)
  const globalBoost = evaluateBoost(globalCfg.rates, userLevel, 'global');
  const hasPlatformBoostOverride =
    sparsePlatform.rates.defaultBoostPct !== undefined || sparsePlatform.rates.boostSchedule !== undefined;
  const platformBoost = evaluateBoost(
    effectivePlatform.rates,
    userLevel,
    hasPlatformBoostOverride ? 'platform' : 'global'
  );

  let activeTimedBoostPct = 0;
  let activeTimedBoostLabel = '';
  if (userId) {
    try {
      const nowIso = new Date().toISOString();
      const timedRow = (await db
        .prepare(`
          SELECT COALESCE(SUM(value_num), 0) AS total_pct,
                 MIN(label) AS first_label,
                 COUNT(*) AS cnt
          FROM user_reward_inventory
          WHERE platform_id = ? AND user_id = ? AND item_type = 'boost_24h'
            AND status = 'active' AND activated_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > ?
        `)
        .get(platformId, userId, nowIso)) as
        | { total_pct: number; first_label: string | null; cnt: number }
        | undefined;
      if (timedRow && Number(timedRow.total_pct) > 0) {
        activeTimedBoostPct = Math.max(0, Math.floor(Number(timedRow.total_pct)));
        activeTimedBoostLabel =
          Number(timedRow.cnt ?? 0) === 1 && timedRow.first_label
            ? String(timedRow.first_label)
            : `+${activeTimedBoostPct}% TIMED BOOST`;
      }
    } catch {
      // Ignore if inventory table is not yet initialized during migration
    }
  }

  let activeGroupDropBoostPct = 0;
  if (
    userId &&
    effectivePlatform.social.groupDrops?.enabled &&
    (effectivePlatform.features['feature.group_drops']?.type ?? 'display') === 'display'
  ) {
    try {
      const nowIso = new Date().toISOString();
      const gdRow = (await db
        .prepare(`
          SELECT id, boost_pct, eligible_mode, min_user_contributions
          FROM group_drop_cycles
          WHERE platform_id = ? AND status = 'boost_live' AND boost_ends_at IS NOT NULL AND boost_ends_at > ?
          ORDER BY cycle_number DESC
          LIMIT 1
        `)
        .get(platformId, nowIso)) as
        | { id: string; boost_pct: number; eligible_mode: string; min_user_contributions: number }
        | undefined;

      if (gdRow && Number(gdRow.boost_pct) > 0) {
        const boosterFloor = Math.max(
          0,
          Number(effectivePlatform.social.ceilings?.minPoolFloorsP?.booster ?? 0)
        );
        const treasuryRow = (await db
          .prepare(`SELECT booster_pool_p FROM platform_treasury WHERE platform_id = ? LIMIT 1`)
          .get(platformId)) as { booster_pool_p?: number } | undefined;
        const boosterBalance = Number(treasuryRow?.booster_pool_p ?? 0);

        if (boosterBalance >= boosterFloor) {
          const userRiskRow = (await db
            .prepare(`
              SELECT
                u.status AS user_status,
                COALESCE(r.risk_status, 'clear') AS risk_status,
                COALESCE(r.payout_hold, 0) AS payout_hold,
                COALESCE(fc.review_status, 'none') AS review_status
              FROM platform_users u
              LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
              LEFT JOIN fraud_cases fc ON fc.platform_id = u.platform_id AND fc.user_id = u.id
              WHERE u.platform_id = ? AND u.id = ?
              LIMIT 1
            `)
            .get(platformId, userId)) as
            | { user_status: string; risk_status: string; payout_hold: number; review_status: string }
            | undefined;

          const eligCfg = effectivePlatform.social.eligibility;
          const userEligible =
            Boolean(userRiskRow) &&
            userRiskRow!.user_status === 'active' &&
            (!eligCfg.disqualifyBlocked ||
              (userRiskRow!.risk_status !== 'blocked' && userRiskRow!.review_status !== 'confirmed_blocked')) &&
            (!eligCfg.disqualifyPendingReview || userRiskRow!.review_status !== 'pending_review') &&
            (!eligCfg.disqualifyWatchlist || userRiskRow!.risk_status !== 'watchlist') &&
            (!eligCfg.disqualifyApprovedHold ||
              (userRiskRow!.review_status !== 'approved_hold' && !Boolean(userRiskRow!.payout_hold)));

          if (userEligible) {
            if (gdRow.eligible_mode === 'all_eligible') {
              activeGroupDropBoostPct = Math.max(0, Math.floor(Number(gdRow.boost_pct)));
            } else {
              const contribRow = (await db
                .prepare(`
                  SELECT COUNT(*) AS cnt
                  FROM group_drop_contributions
                  WHERE platform_id = ? AND cycle_id = ? AND user_id = ?
                `)
                .get(platformId, gdRow.id, userId)) as { cnt: number } | undefined;
              if (Number(contribRow?.cnt ?? 0) >= Math.max(1, Number(gdRow.min_user_contributions ?? 1))) {
                activeGroupDropBoostPct = Math.max(0, Math.floor(Number(gdRow.boost_pct)));
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn('[configResolver] group drop boost lookup failed:', err instanceof Error ? err.message : err);
    }
  }

  const maxTotalBoostPct = Math.max(
    0,
    Number(effectivePlatform.social.ceilings?.maxTotalBoostPct ?? 100)
  );
  const rawStackedPct =
    Math.max(0, platformBoost.pct) +
    Math.max(0, levelBonuses.boostPctBonus) +
    activeTimedBoostPct +
    activeGroupDropBoostPct;
  const stackedPct = Math.min(rawStackedPct, maxTotalBoostPct);
  const labelParts: string[] = [];
  if (platformBoost.pct > 0) labelParts.push(platformBoost.label);
  if (levelBonuses.boostPctBonus > 0) labelParts.push(`+${levelBonuses.boostPctBonus}% LVL ${userLevel}`);
  if (activeTimedBoostPct > 0) labelParts.push(`+${activeTimedBoostPct}% 24H`);
  if (activeGroupDropBoostPct > 0) labelParts.push(`+${activeGroupDropBoostPct}% GROUP`);
  const levelAdjustedLabel =
    labelParts.length > 0
      ? `${labelParts.join(' · ')}${rawStackedPct > maxTotalBoostPct ? ` (CAP ${maxTotalBoostPct}%)` : ''}`
      : activeTimedBoostLabel || platformBoost.label;

  let resolvedBoost: ResolvedBoost = {
    pct: stackedPct,
    label: levelAdjustedLabel,
    source:
      (activeTimedBoostPct > 0 || activeGroupDropBoostPct > 0) &&
      platformBoost.pct === 0 &&
      levelBonuses.boostPctBonus === 0
        ? 'platform'
        : platformBoost.source,
    globalDefaultPct: globalBoost.pct,
    platformDefaultPct: platformBoost.pct,
  };

  if (typeof overrides.boostPct === 'number' && !Number.isNaN(overrides.boostPct)) {
    resolvedBoost = {
      pct: overrides.boostPct,
      label: `${overrides.boostPct}% VIP OVERRIDE`,
      source: 'user_override',
      globalDefaultPct: globalBoost.pct,
      platformDefaultPct: platformBoost.pct,
    };
  }

  // 2. Display Settings resolution per key (Master Global/Platform -> Level Gates -> User Override)
  const allFeatureKeys = new Set<string>([
    ...Object.keys(effectivePlatform.features),
    ...Array.from(levelGates.keys()),
    ...Object.keys(overrides.displaySettings ?? {}),
  ]);

  const effectiveDisplay: DisplaySettingsMap = {};
  const annotatedDisplay: Record<string, AnnotatedConfigField<DisplaySettingsMap[string]>> = {};

  for (const key of allFeatureKeys) {
    const gVal = globalCfg.features[key] ?? { type: 'display' };
    const pVal = sparsePlatform.features[key];
    const basePlatformVal = pVal ?? gVal;
    const uVal = overrides.displaySettings?.[key];
    const gate = levelGates.get(key);

    let levelGatedVal = basePlatformVal;
    if (basePlatformVal.type === 'display' && gate && userLevel < gate.unlockLevel) {
      levelGatedVal = {
        type: gate.lockedMode,
        unlockRequirement: gate.label || `Unlocks at Level ${gate.unlockLevel}`,
      };
    }

    const finalVal = uVal ?? levelGatedVal;
    const source: AnnotatedConfigField<DisplaySettingsMap[string]>['source'] = uVal
      ? 'user_override'
      : pVal
        ? 'platform'
        : 'global';

    effectiveDisplay[key] = finalVal;
    annotatedDisplay[key] = {
      value: finalVal,
      source,
      globalValue: gVal,
      platformValue: basePlatformVal,
      overrideValue: uVal,
    };
  }

  // 3. Payout minimums & referral % (including cumulative level bonuses)
  const globalMins = globalCfg.rates.payoutMinimums;
  const platformMins = effectivePlatform.rates.payoutMinimums;
  const discountMult = Math.max(0.1, 1 - levelBonuses.payoutMinDiscountPct / 100);
  const levelAdjustedMins = {
    paypal: Math.max(10, Math.round(platformMins.paypal * discountMult)),
    bank: Math.max(10, Math.round(platformMins.bank * discountMult)),
    crypto: Math.max(10, Math.round(platformMins.crypto * discountMult)),
  };

  const effectiveMins = {
    paypal: overrides.payoutMinOverride?.paypal ?? levelAdjustedMins.paypal,
    bank: overrides.payoutMinOverride?.bank ?? levelAdjustedMins.bank,
    crypto: overrides.payoutMinOverride?.crypto ?? levelAdjustedMins.crypto,
  };

  const hasMinOverride =
    overrides.payoutMinOverride &&
    (overrides.payoutMinOverride.paypal !== undefined ||
      overrides.payoutMinOverride.bank !== undefined ||
      overrides.payoutMinOverride.crypto !== undefined);

  const referralPct = Math.min(100, effectivePlatform.rates.referralPct + levelBonuses.referralPctBonus);
  const thirdPartyXp = effectivePlatform.rates.thirdPartyXp ?? { successXp: 25, screenoutXp: 5 };

  return {
    effective: {
      boost: resolvedBoost,
      displaySettings: effectiveDisplay,
      rates: {
        referralPct,
        payoutMinimums: effectiveMins,
        thirdPartyXp,
      },
      social: effectivePlatform.social,
    },
    annotated: {
      boostPct: {
        value: resolvedBoost.pct,
        source: resolvedBoost.source,
        globalValue: globalBoost.pct,
        platformValue: platformBoost.pct,
        overrideValue: typeof overrides.boostPct === 'number' ? overrides.boostPct : undefined,
      },
      referralPct: {
        value: referralPct,
        source: sparsePlatform.rates.referralPct !== undefined ? 'platform' : 'global',
        globalValue: globalCfg.rates.referralPct,
        platformValue: effectivePlatform.rates.referralPct,
      },
      payoutMinimums: {
        value: effectiveMins,
        source: hasMinOverride ? 'user_override' : sparsePlatform.rates.payoutMinimums !== undefined ? 'platform' : 'global',
        globalValue: globalMins,
        platformValue: platformMins,
        overrideValue: hasMinOverride ? effectiveMins : undefined,
      },
      displaySettings: annotatedDisplay,
    },
    rawOverrides: overrides,
  };
}

