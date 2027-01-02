import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type { SocialEconomyConfig, SparseSocialEconomyConfig } from '../../types';
import InfoHint from './InfoHint';
import NumericInput from './NumericInput';
import { describeSocialCadences } from './cadenceLabels';
import DropsConfigPanel from './DropsConfigPanel';
import GroupDropsConfigPanel from './GroupDropsConfigPanel';
import FriendsVaultsConfigPanel from './FriendsVaultsConfigPanel';
import BadgeManagerPanel from './BadgeManagerPanel';
import CommunitySurveysModeration from './CommunitySurveysModeration';

const DAY_OPTIONS = [
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
];

const TIMEZONE_OPTIONS = [
  'Europe/London',
  'UTC',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
];

type SocialSectionKey = keyof SocialEconomyConfig;

export const DEFAULT_SOCIAL_ECONOMY_CONFIG: SocialEconomyConfig = {
  cadences: {
    timezone: 'Europe/London',
    dailyResetHour: 0,
    dailyResetMinute: 0,
    weeklyResetDayOfWeek: 1,
    weeklyResetHour: 0,
    weeklyResetMinute: 0,
    monthlyResetDayOfMonth: 1,
    monthlyResetHour: 0,
    monthlyResetMinute: 0,
    friendStreakSettlementDayOfWeek: 0,
    friendStreakSettlementHour: 20,
    friendStreakSettlementMinute: 0,
    friendVaultSettlementDayOfWeek: 0,
    friendVaultSettlementHour: 20,
    friendVaultSettlementMinute: 0,
  },
  ceilings: {
    maxTotalBoostPct: 100,
    maxReferralBonusPct: 50,
    maxWeeklyPairBonusP: 500,
    maxDailyUserSocialBonusP: 500,
    maxWeeklyUserSocialBonusP: 2000,
    minPoolFloorsP: {
      perks: 5000,
      booster: 5000,
      referrals: 5000,
      reserve: 10000,
    },
  },
  cleanSurveys: {
    excludeAdminAdjust: true,
    excludeCommunitySurveys: true,
    excludeScreenouts: true,
    excludeFailedQuality: true,
    subtractReversals: true,
    deductReversalsInCurrentWindow: true,
    allowNegativeWindowScore: true,
    hideNegativeFromPublicLeaderboard: true,
    includeReferralBonusInLeaderboard: false,
    includeLevelRewardsInLeaderboard: false,
    includePerkCreditsInLeaderboard: false,
    minCleanSurveySeconds: 0,
  },
  communitySurveys: {
    freeXp: 10,
    paidBoostedXp: 20,
    dailyXpCap: 100,
    weeklyXpCap: 400,
    dailyCompletionXpCap: 10,
    cooldownMinutes: 2,
    maxRewardedPerHostPerDay: 2,
    maxRewardedPerHostTotal: 5,
    allowSubmitWhenCapped: true,
    silentCapEnforcement: true,
    excludeFromLeaderboards: true,
    excludeFromGroupDrops: true,
    freeHostQuotaPerWeek: 2,
    paidHostMinSpendP: 50,
    blockExternalUrls: true,
    minHostLevel: 1,
    boostRevenuePool: 'perks',
    autoHideFlagThreshold: 3,
    maxQuestionsFree: 5,
    maxQuestionsBoosted: 10,
    maxResponsesFree: 50,
    maxResponsesBoosted: 500,
  },
  activityFeed: {
    enabled: true,
    minPayoutEventP: 500,
    minArenaWinStreak: 2,
    minCleanSurveyMilestone: 5,
    delaySeconds: 60,
    maxItems: 50,
    includePodiumWins: true,
    includeGroupDrops: true,
    includeFriendVaults: true,
    handleDisplayMode: 'masked',
    emptyStateMode: 'hide',
    includeSoloInArenaStreak: false,
  },
  eligibility: {
    disqualifyBlocked: true,
    disqualifyPendingReview: true,
    disqualifyWatchlist: false,
    disqualifyApprovedHold: false,
  },
  leaderboard: {
    defaultPeriod: 'weekly',
    fundingPool: 'perks',
    autoSettlePodiumPrizes: true,
    maxEntries: 50,
    allTimeEnabled: true,
    periods: {
      daily: {
        enabled: true,
        minNetSurveys: 2,
        minNetEarningsP: 50,
        prizes: [
          { rankFrom: 1, rankTo: 1, prizeP: 50, prizeXp: 40, badgeKey: 'daily_champ' },
          { rankFrom: 2, rankTo: 2, prizeP: 25, prizeXp: 25 },
          { rankFrom: 3, rankTo: 3, prizeP: 10, prizeXp: 15 },
        ],
      },
      weekly: {
        enabled: true,
        minNetSurveys: 5,
        minNetEarningsP: 150,
        prizes: [
          { rankFrom: 1, rankTo: 1, prizeP: 200, prizeXp: 150, badgeKey: 'weekly_champ' },
          { rankFrom: 2, rankTo: 2, prizeP: 100, prizeXp: 90, badgeKey: 'weekly_podium' },
          { rankFrom: 3, rankTo: 3, prizeP: 50, prizeXp: 50, badgeKey: 'weekly_podium' },
        ],
      },
      monthly: {
        enabled: true,
        minNetSurveys: 15,
        minNetEarningsP: 500,
        prizes: [
          { rankFrom: 1, rankTo: 1, prizeP: 500, prizeXp: 300, badgeKey: 'monthly_champ' },
          { rankFrom: 2, rankTo: 2, prizeP: 250, prizeXp: 180, badgeKey: 'monthly_podium' },
          { rankFrom: 3, rankTo: 3, prizeP: 125, prizeXp: 100, badgeKey: 'monthly_podium' },
        ],
      },
    },
  },
  drops: {
    enabled: true,
    fundingPool: 'perks',
    floorFallbackMode: 'pay_full_then_pause',
    fallbackXp: 15,
    maxDropsPerUserPerDay: 5,
    maxDropsPerUserPerWeek: 20,
    emitToActivityFeed: true,
    minFeedPayoutP: 50,
    entries: [
      {
        key: 'xp_small',
        label: '+25 XP',
        rewardType: 'bonus_xp',
        value: 25,
        weight: 32,
        rarity: 'common',
        enabled: true,
        announceInFeed: false,
      },
      {
        key: 'p_small',
        label: 'P25 Bonus',
        rewardType: 'bonus_p',
        value: 25,
        weight: 26,
        rarity: 'common',
        enabled: true,
        announceInFeed: false,
      },
      {
        key: 'boost_24h_10',
        label: '+10% Boost (24h)',
        rewardType: 'boost_24h',
        value: 10,
        durationHours: 24,
        weight: 16,
        rarity: 'uncommon',
        enabled: true,
        announceInFeed: true,
      },
      {
        key: 'streak_shield_1',
        label: 'Streak Shield',
        rewardType: 'streak_shield',
        value: 1,
        weight: 10,
        rarity: 'uncommon',
        enabled: true,
        announceInFeed: false,
      },
      {
        key: 'arena_ticket_50',
        label: 'P50 Arena Ticket',
        rewardType: 'arena_ticket',
        value: 50,
        weight: 8,
        rarity: 'rare',
        enabled: true,
        announceInFeed: true,
      },
      {
        key: 'fee_free_voucher',
        label: 'Fee-Free Payout Voucher',
        rewardType: 'fee_free_payout_voucher',
        value: 1,
        weight: 5,
        rarity: 'rare',
        enabled: true,
        announceInFeed: true,
      },
      {
        key: 'combo_p_xp',
        label: 'Combo: P50 + 40 XP',
        rewardType: 'bonus_p',
        value: 50,
        bonusRewards: [{ rewardType: 'bonus_xp', value: 40, label: '+40 XP' }],
        weight: 8,
        rarity: 'rare',
        enabled: true,
        announceInFeed: true,
      },
      {
        key: 'p_jackpot',
        label: 'P250 Jackpot',
        rewardType: 'bonus_p',
        value: 250,
        weight: 3,
        rarity: 'epic',
        enabled: true,
        announceInFeed: true,
      },
    ],
    tables: [
      {
        key: 'default',
        label: 'Mystery Chest',
        description: 'Balanced mix of bonus points, XP, boosts, vouchers, and combo bundles.',
        enabled: true,
        entries: [
          { key: 'xp_small', label: '+25 XP', rewardType: 'bonus_xp', value: 25, weight: 30, rarity: 'common', enabled: true, announceInFeed: false },
          { key: 'p_small', label: 'P25 Bonus', rewardType: 'bonus_p', value: 25, weight: 24, rarity: 'common', enabled: true, announceInFeed: false },
          { key: 'boost_24h_10', label: '+10% Boost (24h)', rewardType: 'boost_24h', value: 10, durationHours: 24, weight: 14, rarity: 'uncommon', enabled: true, announceInFeed: true },
          { key: 'streak_shield_1', label: 'Streak Shield', rewardType: 'streak_shield', value: 1, weight: 8, rarity: 'uncommon', enabled: true, announceInFeed: false },
          { key: 'arena_ticket_50', label: 'P50 Arena Ticket', rewardType: 'arena_ticket', value: 50, weight: 8, rarity: 'rare', enabled: true, announceInFeed: true },
          { key: 'fee_free_voucher', label: 'Fee-Free Payout Voucher', rewardType: 'fee_free_payout_voucher', value: 1, weight: 5, rarity: 'rare', enabled: true, announceInFeed: true },
          { key: 'combo_p_xp', label: 'Combo: P50 + 40 XP', rewardType: 'bonus_p', value: 50, bonusRewards: [{ rewardType: 'bonus_xp', value: 40, label: '+40 XP' }], weight: 8, rarity: 'rare', enabled: true, announceInFeed: true },
          { key: 'p_jackpot', label: 'P250 Jackpot', rewardType: 'bonus_p', value: 250, weight: 3, rarity: 'epic', enabled: true, announceInFeed: true },
        ],
      },
      {
        key: 'points_only',
        label: 'Points Crate',
        description: 'Guaranteed Bonus Points (P) every single time you unlock it.',
        enabled: true,
        entries: [
          { key: 'p_20', label: 'P20 Points', rewardType: 'bonus_p', value: 20, weight: 45, rarity: 'common', enabled: true, announceInFeed: false },
          { key: 'p_50', label: 'P50 Points', rewardType: 'bonus_p', value: 50, weight: 30, rarity: 'uncommon', enabled: true, announceInFeed: true },
          { key: 'p_100', label: 'P100 Stash', rewardType: 'bonus_p', value: 100, weight: 18, rarity: 'rare', enabled: true, announceInFeed: true },
          { key: 'p_300', label: 'P300 Vault', rewardType: 'bonus_p', value: 300, weight: 7, rarity: 'epic', enabled: true, announceInFeed: true },
        ],
      },
      {
        key: 'xp_only',
        label: 'XP Capsule',
        description: 'Pure XP boost to race up your Milestone Pass faster.',
        enabled: true,
        entries: [
          { key: 'xp_25', label: '+25 XP', rewardType: 'bonus_xp', value: 25, weight: 45, rarity: 'common', enabled: true, announceInFeed: false },
          { key: 'xp_60', label: '+60 XP', rewardType: 'bonus_xp', value: 60, weight: 30, rarity: 'uncommon', enabled: true, announceInFeed: false },
          { key: 'xp_125', label: '+125 XP', rewardType: 'bonus_xp', value: 125, weight: 18, rarity: 'rare', enabled: true, announceInFeed: true },
          { key: 'xp_250', label: '+250 XP Surge', rewardType: 'bonus_xp', value: 250, weight: 7, rarity: 'epic', enabled: true, announceInFeed: true },
        ],
      },
    ],
  },
  groupDrops: {
    enabled: true,
    targetCleanSurveys: 100,
    boostPct: 15,
    boostDurationHours: 48,
    eligibleMode: 'contributors_only',
    minUserContributions: 1,
    bonusChestTableKey: null,
    bonusChestCount: 0,
    cooldownHoursAfterBoost: 0,
  },
  friends: {
    enabled: true,
    maxActiveFriends: 50,
    maxPendingOutgoing: 20,
    inviteLinkEnabled: true,
    inviteLinkDefaultMaxUses: 10,
    inviteLinkExpiresHours: 168,
    declineCooldownHours: 24,
    maxRequestsPerDay: 15,
  },
  friendStreaks: {
    enabled: true,
    requireReferralLink: true,
    minSurveysPerUserPerWeek: 2,
    bonusPerUserP: 50,
    bonusPerUserXp: 40,
    fundingPool: 'referrals',
    badgeKey: null,
    autoSettle: true,
    resetStreakOnSkip: true,
    streakMultiplierTiers: [
      { minWeek: 1, bonusMultiplierPct: 100 },
      { minWeek: 4, bonusMultiplierPct: 125 },
      { minWeek: 8, bonusMultiplierPct: 150 },
    ],
    replaceSignupBonus: false,
  },
  friendVaults: {
    enabled: true,
    minMembers: 2,
    maxMembers: 4,
    maxActiveVaultsPerOwner: 3,
    maxTotalVaultMemberships: 3,
    allowMultipleVaultsTogether: false,
    maxSharedVaultsPerPair: 1,
    minSurveysPerMemberPerWeek: 3,
    baseVaultBonusP: 100,
    baseVaultBonusXp: 75,
    perExtraMemberBonusP: 25,
    boostPctReward: 10,
    boostDurationHours: 24,
    dropTableKey: null,
    badgeKey: null,
    fundingPool: 'perks',
    requireAllMembersClean: true,
    autoSettle: true,
  },
  nudges: {
    enabled: true,
    maxVisiblePerSession: 2,
    snoozeHoursDefault: 24,
    showStreakNudge: true,
    showVaultNudge: true,
    nearUnlockSurveysRemaining: 2,
  },
};

function cloneObj<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

interface SocialConfigSectionProps {
  isGlobalScope: boolean;
  selectedPlatform: string;
  globalSocial: SocialEconomyConfig;
  platformSocialOverrides: SparseSocialEconomyConfig;
  onChangeGlobalSocial: (next: SocialEconomyConfig) => void;
  onChangePlatformSocial: (next: SparseSocialEconomyConfig) => void;
  defaultExpanded?: boolean;
}

export default function SocialConfigSection({
  isGlobalScope,
  selectedPlatform,
  globalSocial,
  platformSocialOverrides,
  onChangeGlobalSocial,
  onChangePlatformSocial,
  defaultExpanded = false,
}: SocialConfigSectionProps) {
  const [expanded, setExpanded] = useState(Boolean(defaultExpanded));

  const hasOverride = (key: SocialSectionKey) =>
    !isGlobalScope && platformSocialOverrides[key] !== undefined;

  const toggleOverride = (key: SocialSectionKey) => {
    if (hasOverride(key)) {
      const next = { ...platformSocialOverrides };
      delete next[key];
      onChangePlatformSocial(next);
    } else {
      onChangePlatformSocial({
        ...platformSocialOverrides,
        [key]: cloneObj(globalSocial[key] ?? DEFAULT_SOCIAL_ECONOMY_CONFIG[key]),
      });
    }
  };

  const getSection = <K extends SocialSectionKey>(key: K): SocialEconomyConfig[K] => {
    const baseGlobal = (globalSocial[key] ?? DEFAULT_SOCIAL_ECONOMY_CONFIG[key]) as SocialEconomyConfig[K];
    if (isGlobalScope) return baseGlobal;
    const over = platformSocialOverrides[key];
    if (!over) return baseGlobal;
    if (key === 'ceilings') {
      const gCeil = (globalSocial.ceilings ?? DEFAULT_SOCIAL_ECONOMY_CONFIG.ceilings);
      const oCeil = over as SparseSocialEconomyConfig['ceilings'];
      return {
        ...gCeil,
        ...oCeil,
        minPoolFloorsP: {
          ...gCeil.minPoolFloorsP,
          ...(oCeil?.minPoolFloorsP ?? {}),
        },
      } as SocialEconomyConfig[K];
    }
    if (key === 'leaderboard') {
      const gLb = (globalSocial.leaderboard ?? DEFAULT_SOCIAL_ECONOMY_CONFIG.leaderboard);
      const oLb = over as SparseSocialEconomyConfig['leaderboard'];
      return {
        ...gLb,
        ...oLb,
        periods: {
          daily: { ...gLb.periods.daily, ...(oLb?.periods?.daily ?? {}) },
          weekly: { ...gLb.periods.weekly, ...(oLb?.periods?.weekly ?? {}) },
          monthly: { ...gLb.periods.monthly, ...(oLb?.periods?.monthly ?? {}) },
        },
      } as SocialEconomyConfig[K];
    }
    return {
      ...baseGlobal,
      ...over,
    } as SocialEconomyConfig[K];
  };

  const patchSection = <K extends SocialSectionKey>(key: K, patch: Record<string, unknown>) => {
    if (isGlobalScope) {
      const baseGlobal = (globalSocial[key] ?? DEFAULT_SOCIAL_ECONOMY_CONFIG[key]) as unknown as Record<string, unknown>;
      onChangeGlobalSocial({
        ...globalSocial,
        [key]: {
          ...baseGlobal,
          ...patch,
        },
      });
      return;
    }
    const existing = getSection(key);
    onChangePlatformSocial({
      ...platformSocialOverrides,
      [key]: {
        ...existing,
        ...patch,
      },
    });
  };

  const overrideCount = Object.keys(platformSocialOverrides).length;

  const renderSectionHeader = (key: SocialSectionKey, title: string, summary: string) => {
    const overridden = hasOverride(key);
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
        <div>
          <h4 className="text-xs font-extrabold uppercase text-white">{title}</h4>
          <p className="text-[0.65rem] text-gray-400">{summary}</p>
        </div>
        {!isGlobalScope && (
          <button
            type="button"
            onClick={() => toggleOverride(key)}
            className={`text-[0.6rem] uppercase font-extrabold px-2.5 py-1 rounded-lg border transition-colors ${
              overridden
                ? 'text-[#eb008b] border-[#eb008b]/40 bg-[#eb008b]/10'
                : 'text-[#00d4ff] border-[#00d4ff]/30 bg-[#00d4ff]/10'
            }`}
          >
            {overridden ? 'Reset to Global Sync' : `Override on ${selectedPlatform.toUpperCase()}`}
          </button>
        )}
      </div>
    );
  };

  const numberField = (
    label: string,
    value: number,
    min: number,
    max: number,
    onChange: (val: number) => void,
    hint?: string,
    meta?: { defaultText?: string; rangeText?: string }
  ) => (
    <label className="block">
      <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
        <span>{label}</span>
        {hint && (
          <InfoHint
            label={`${label} info`}
            text={hint}
            defaultText={meta?.defaultText}
            rangeText={meta?.rangeText}
          />
        )}
      </span>
      <NumericInput
        value={value}
        min={min}
        max={max}
        integer
        label={label}
        onChangeValue={onChange}
        className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none focus:border-[#00d4ff]/60"
      />
    </label>
  );

  const toggleField = (
    label: string,
    checked: boolean,
    onChange: (val: boolean) => void,
    hint?: string
  ) => (
    <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-[#00d4ff]"
      />
      <span className="inline-flex items-center gap-1">
        <span>{label}</span>
        {hint && <InfoHint label={`${label} info`} text={hint} />}
      </span>
    </label>
  );

  const cadences = getSection('cadences');
  const ceilings = getSection('ceilings');
  const cleanSurveys = getSection('cleanSurveys');
  const communitySurveys = getSection('communitySurveys');
  const activityFeed = getSection('activityFeed');
  const eligibility = getSection('eligibility');
  const leaderboard = getSection('leaderboard');
  const drops = getSection('drops');
  const groupDrops = getSection('groupDrops');
  const friends = getSection('friends');
  const friendStreaks = getSection('friendStreaks');
  const friendVaults = getSection('friendVaults');
  const nudges = getSection('nudges');

  const patchLeaderboardPeriod = (
    periodKey: 'daily' | 'weekly' | 'monthly',
    patch: Partial<SocialEconomyConfig['leaderboard']['periods']['daily']>
  ) => {
    patchSection('leaderboard', {
      periods: {
        ...leaderboard.periods,
        [periodKey]: {
          ...leaderboard.periods[periodKey],
          ...patch,
        },
      },
    });
  };

  return (
    <div className="glass-card-purple rounded-2xl border border-white/10 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#00d4ff]/15 border border-[#00d4ff]/30 flex items-center justify-center shrink-0">
            <ShieldCheck size={16} className="text-[#00d4ff]" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-extrabold uppercase text-[#00d4ff]">
                {isGlobalScope
                  ? 'Social & Guardrails'
                  : `${selectedPlatform.toUpperCase()} Social & Guardrails`}
              </h3>
              {!isGlobalScope && (
                <span
                  className={`text-[0.55rem] uppercase font-extrabold px-2 py-0.5 rounded-full border ${
                    overrideCount > 0
                      ? 'text-[#eb008b] border-[#eb008b]/40 bg-[#eb008b]/10'
                      : 'text-[#00d4ff] border-[#00d4ff]/30 bg-[#00d4ff]/10'
                  }`}
                >
                  {overrideCount > 0 ? `${overrideCount} Override${overrideCount === 1 ? '' : 's'}` : 'Global Sync'}
                </span>
              )}
            </div>
            <p className="text-xs text-gray-400 truncate">
              Reset cadences ({cadences.timezone}), additive ceilings, pool floors, clean-survey rules, Group Drops &amp; feed filters
            </p>
          </div>
        </div>
        {expanded ? (
          <ChevronDown size={18} className="text-gray-400 shrink-0" />
        ) : (
          <ChevronRight size={18} className="text-gray-400 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-5 pb-5 pt-2 space-y-5 border-t border-white/10">
          {/* 1. Cadences */}
          <div className="glass-card p-4 rounded-xl space-y-3">
            {renderSectionHeader(
              'cadences',
              'Reset & Settlement Cadences',
              `Schedules in ${cadences.timezone} for leaderboards, friend streaks, and vaults.`
            )}
            {(isGlobalScope || hasOverride('cadences')) && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block">
                    <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                      <span>Timezone</span>
                      <InfoHint
                        label="Platform timezone info"
                        text="IANA timezone used for DST-aware Daily, Weekly, and Monthly leaderboard resets, Friend Streak checks, Friend Vault payouts, and scheduled boost days."
                      />
                    </span>
                    <select
                      value={TIMEZONE_OPTIONS.includes(cadences.timezone) ? cadences.timezone : 'Europe/London'}
                      onChange={(e) => patchSection('cadences', { timezone: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    >
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </label>
                  {numberField(
                    'Daily Reset Hour',
                    cadences.dailyResetHour,
                    0,
                    23,
                    (v) => patchSection('cadences', { dailyResetHour: v }),
                    'Local hour (0–23 in configured Timezone) when Daily leaderboards and daily Community Survey XP caps roll over.'
                  )}
                  {numberField(
                    'Daily Reset Min',
                    cadences.dailyResetMinute,
                    0,
                    59,
                    (v) => patchSection('cadences', { dailyResetMinute: v }),
                    'Minute past the hour (0–59) when the daily reset window rolls over.'
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block">
                    <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                      <span>Weekly Reset Day</span>
                      <InfoHint
                        label="Weekly Reset Day info"
                        text="Weekday on which the Weekly leaderboard closes, settles podium prizes, and starts a new weekly window."
                      />
                    </span>
                    <select
                      value={cadences.weeklyResetDayOfWeek}
                      onChange={(e) => patchSection('cadences', { weeklyResetDayOfWeek: Number(e.target.value) })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    >
                      {DAY_OPTIONS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {numberField(
                    'Weekly Reset Hour',
                    cadences.weeklyResetHour,
                    0,
                    23,
                    (v) => patchSection('cadences', { weeklyResetHour: v }),
                    'Hour (0–23) on Weekly Reset Day when weekly leaderboards and weekly XP caps roll over.'
                  )}
                  {numberField(
                    'Monthly Reset Day (1–28)',
                    cadences.monthlyResetDayOfMonth,
                    1,
                    28,
                    (v) => patchSection('cadences', { monthlyResetDayOfMonth: v }),
                    'Calendar day of the month (capped at 1–28 so every month has a valid date) when Monthly leaderboards settle and reset.'
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <label className="block">
                    <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                      <span>Friend Streak Day</span>
                      <InfoHint
                        label="Friend Streak Settlement Day info"
                        text={`Weekday when paired Friend Streak progress evaluates and settles (currently ${describeSocialCadences(cadences).friendStreak}).`}
                      />
                    </span>
                    <select
                      value={cadences.friendStreakSettlementDayOfWeek}
                      onChange={(e) =>
                        patchSection('cadences', { friendStreakSettlementDayOfWeek: Number(e.target.value) })
                      }
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    >
                      {DAY_OPTIONS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {numberField(
                    'Streak Hour',
                    cadences.friendStreakSettlementHour,
                    0,
                    23,
                    (v) => patchSection('cadences', { friendStreakSettlementHour: v }),
                    'Local hour (0–23) when weekly Friend Streak settlement executes.'
                  )}
                  <label className="block">
                    <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                      <span>Friend Vault Day</span>
                      <InfoHint
                        label="Friend Vault Settlement Day info"
                        text="Configured weekday when shared Friend Vault bonuses distribute to eligible friends."
                      />
                    </span>
                    <select
                      value={cadences.friendVaultSettlementDayOfWeek}
                      onChange={(e) =>
                        patchSection('cadences', { friendVaultSettlementDayOfWeek: Number(e.target.value) })
                      }
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    >
                      {DAY_OPTIONS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {numberField(
                    'Vault Hour',
                    cadences.friendVaultSettlementHour,
                    0,
                    23,
                    (v) => patchSection('cadences', { friendVaultSettlementHour: v }),
                    'Local hour (0–23) when Friend Vault settlement triggers.'
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 2. Additive Ceilings & Pool Floors */}
          <div className="glass-card p-4 rounded-xl space-y-3">
            {renderSectionHeader(
              'ceilings',
              'Additive Stacking Ceilings & Pool Floors',
              'Hard caps for additive boosts, referrals, friend pairs, user daily/weekly bonuses, and pool solvency floors.'
            )}
            {(isGlobalScope || hasOverride('ceilings')) && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {numberField(
                    'Max Total Boost %',
                    ceilings.maxTotalBoostPct,
                    0,
                    500,
                    (v) => patchSection('ceilings', { maxTotalBoostPct: v }),
                    'Hard ceiling on combined additive boost percentage (Base + Scheduled + Level Passive + User Override). Prevents runaway stacking above margin.'
                  )}
                  {numberField(
                    'Max Referral %',
                    ceilings.maxReferralBonusPct,
                    0,
                    100,
                    (v) => patchSection('ceilings', { maxReferralBonusPct: v }),
                    'Hard cap on total referral commission percentage even when stacked with Level passive referral bonuses.'
                  )}
                  {numberField(
                    'Max Pair / Wk (P)',
                    ceilings.maxWeeklyPairBonusP,
                    0,
                    1_000_000,
                    (v) => patchSection('ceilings', { maxWeeklyPairBonusP: v }),
                    'Maximum P points any single friend pair can earn together in a week from Streak/Vault bonuses.'
                  )}
                  {numberField(
                    'Max User / Day (P)',
                    ceilings.maxDailyUserSocialBonusP,
                    0,
                    1_000_000,
                    (v) => patchSection('ceilings', { maxDailyUserSocialBonusP: v }),
                    'Maximum social bonus P (podiums, drops, friend vaults) one user can receive per day.'
                  )}
                  {numberField(
                    'Max User / Wk (P)',
                    ceilings.maxWeeklyUserSocialBonusP,
                    0,
                    5_000_000,
                    (v) => patchSection('ceilings', { maxWeeklyUserSocialBonusP: v }),
                    'Maximum social bonus P one user can receive across an entire weekly cadence window.'
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 border-t border-white/5">
                  {(['perks', 'booster', 'referrals', 'reserve'] as const).map((poolKey) => (
                    <div key={poolKey}>
                      {numberField(
                        `${poolKey.toUpperCase()} Floor (P)`,
                        ceilings.minPoolFloorsP[poolKey],
                        0,
                        100_000_000,
                        (v) =>
                          patchSection('ceilings', {
                            minPoolFloorsP: {
                              ...ceilings.minPoolFloorsP,
                              [poolKey]: v,
                            },
                          }),
                        `Minimum solvency floor (P) for the ${poolKey.toUpperCase()} pool. Automated social/bonus payouts drawing from this pool pause if a debit would push it below this floor.`
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3. Community Surveys & XP-Farming Caps */}
          <div className="glass-card p-4 rounded-xl space-y-3">
            {renderSectionHeader(
              'communitySurveys',
              'Community Surveys & XP-Farming Caps',
              'Respondents earn 0 P. Caps silently stop XP farming while optionally allowing genuine submissions.'
            )}
            {(isGlobalScope || hasOverride('communitySurveys')) && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {numberField(
                    'Free Survey XP',
                    communitySurveys.freeXp,
                    0,
                    500,
                    (v) => patchSection('communitySurveys', { freeXp: v }),
                    'XP granted per completion on a free community-hosted survey (within daily/weekly XP caps).'
                  )}
                  {numberField(
                    'Paid/Boosted XP',
                    communitySurveys.paidBoostedXp,
                    0,
                    1000,
                    (v) => patchSection('communitySurveys', { paidBoostedXp: v }),
                    'Higher XP granted per completion on paid/boosted community surveys.'
                  )}
                  {numberField(
                    'Daily XP Cap',
                    communitySurveys.dailyXpCap,
                    0,
                    10_000,
                    (v) => patchSection('communitySurveys', { dailyXpCap: v }),
                    'Maximum total XP a respondent can farm from Community Surveys in a single day.'
                  )}
                  {numberField(
                    'Weekly XP Cap',
                    communitySurveys.weeklyXpCap,
                    0,
                    50_000,
                    (v) => patchSection('communitySurveys', { weeklyXpCap: v }),
                    'Maximum total XP a respondent can earn from Community Surveys in a single weekly window.'
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {numberField(
                    'Rewarded / Day',
                    communitySurveys.dailyCompletionXpCap,
                    0,
                    500,
                    (v) => patchSection('communitySurveys', { dailyCompletionXpCap: v }),
                    'Maximum number of Community Survey completions per day that actually award XP.'
                  )}
                  {numberField(
                    'Cooldown (Min)',
                    communitySurveys.cooldownMinutes,
                    0,
                    1440,
                    (v) => patchSection('communitySurveys', { cooldownMinutes: v }),
                    'Minimum wait time (minutes) between rewarded Community Survey submissions per user.'
                  )}
                  {numberField(
                    'Same Host / Day',
                    communitySurveys.maxRewardedPerHostPerDay,
                    0,
                    100,
                    (v) => patchSection('communitySurveys', { maxRewardedPerHostPerDay: v }),
                    'Limits how many surveys from the same host a user can earn XP from in one day (prevents friend ring XP trading).'
                  )}
                  {numberField(
                    'Same Host Total',
                    communitySurveys.maxRewardedPerHostTotal,
                    0,
                    1000,
                    (v) => patchSection('communitySurveys', { maxRewardedPerHostTotal: v }),
                    'Lifetime limit on XP-rewarded completions from the same survey host.'
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {numberField(
                    'Free Host Quota / Wk',
                    communitySurveys.freeHostQuotaPerWeek,
                    0,
                    100,
                    (v) => patchSection('communitySurveys', { freeHostQuotaPerWeek: v }),
                    'Number of free community surveys a user can publish per week before needing Paid Boost spend.'
                  )}
                  {numberField(
                    'Paid Min Spend (P)',
                    communitySurveys.paidHostMinSpendP,
                    0,
                    1_000_000,
                    (v) => patchSection('communitySurveys', { paidHostMinSpendP: v }),
                    'Minimum P fee required to publish a boosted/promoted community survey beyond the free weekly quota.'
                  )}
                  {numberField(
                    'Min Host Level',
                    communitySurveys.minHostLevel,
                    1,
                    100,
                    (v) => patchSection('communitySurveys', { minHostLevel: v }),
                    'Minimum user pass level required before a user can host Community Surveys (default: 1, range: 1–100). Prevents throwaway spam accounts.'
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <label className="block space-y-1">
                    <span className="flex items-center gap-1 text-[0.68rem] font-semibold text-gray-300">
                      Boost Fee Pool
                      <InfoHint text="Destination treasury pool when members spend P to boost a Community Survey. Default: Perks Pool. Safe options: Perks, Reserve, or Surveys pool. Keeps double-entry master balance unchanged." />
                    </span>
                    <select
                      value={communitySurveys.boostRevenuePool ?? 'perks'}
                      onChange={(e) =>
                        patchSection('communitySurveys', {
                          boostRevenuePool: e.target.value as 'perks' | 'reserve' | 'surveys',
                        })
                      }
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/50"
                    >
                      <option value="perks">Perks Pool (default)</option>
                      <option value="reserve">Reserve Pool</option>
                      <option value="surveys">Surveys Pool</option>
                    </select>
                  </label>
                  {numberField(
                    'Auto-Hide Flag Limit',
                    communitySurveys.autoHideFlagThreshold ?? 3,
                    1,
                    25,
                    (v) => patchSection('communitySurveys', { autoHideFlagThreshold: v }),
                    'Number of unique member reports before a Community Survey is automatically hidden and moved to Flagged status for staff review (default: 3, safe range: 1–25). Logs a host notification hook.'
                  )}
                  {numberField(
                    'Max Qs (Free)',
                    communitySurveys.maxQuestionsFree ?? 5,
                    1,
                    50,
                    (v) => patchSection('communitySurveys', { maxQuestionsFree: v }),
                    'Maximum number of questions allowed in a free user-hosted Community Survey (default: 5, safe range: 1–50). Keeps free surveys quick and focused.'
                  )}
                  {numberField(
                    'Max Qs (Boosted)',
                    communitySurveys.maxQuestionsBoosted ?? 10,
                    1,
                    50,
                    (v) => patchSection('communitySurveys', { maxQuestionsBoosted: v }),
                    'Maximum number of questions allowed in a paid/boosted Community Survey (default: 10, safe range: 1–50). Rewards paying hosts with extra question slots.'
                  )}
                  {numberField(
                    'Max Replies (Free)',
                    communitySurveys.maxResponsesFree ?? 50,
                    0,
                    5000,
                    (v) => patchSection('communitySurveys', { maxResponsesFree: v }),
                    'Maximum responses accepted for a free user-hosted Community Survey (default: 50, safe range: 0–5000; 0 = Unlimited). Blank limits auto-default to this cap.'
                  )}
                  {numberField(
                    'Max Replies (Boosted)',
                    communitySurveys.maxResponsesBoosted ?? 500,
                    0,
                    5000,
                    (v) => patchSection('communitySurveys', { maxResponsesBoosted: v }),
                    'Maximum responses accepted for a paid/boosted Community Survey (default: 500, safe range: 0–5000; 0 = Unlimited). Gives boosted surveys higher reach.'
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  {toggleField(
                    'Allow Submit When Capped (0 XP)',
                    communitySurveys.allowSubmitWhenCapped,
                    (v) => patchSection('communitySurveys', { allowSubmitWhenCapped: v }),
                    'Users who hit XP caps can still answer community surveys with 0 XP awarded rather than being hard-blocked.'
                  )}
                  {toggleField(
                    'Silent Cap Enforcement',
                    communitySurveys.silentCapEnforcement,
                    (v) => patchSection('communitySurveys', { silentCapEnforcement: v }),
                    'Does not notify or show a cap warning toast when a user reaches Community XP limits — farming quietly yields 0 XP.'
                  )}
                  {toggleField(
                    'Block External URLs',
                    communitySurveys.blockExternalUrls,
                    (v) => patchSection('communitySurveys', { blockExternalUrls: v }),
                    'Strips or rejects http/https links inside community survey prompts & choices to block phishing/off-platform redirects.'
                  )}
                  {toggleField(
                    'Exclude from Leaderboards',
                    communitySurveys.excludeFromLeaderboards,
                    (v) => patchSection('communitySurveys', { excludeFromLeaderboards: v }),
                    'Ensures community surveys never count toward clean survey counts or leaderboard rankings.'
                  )}
                  {toggleField(
                    'Exclude from Group Drops',
                    communitySurveys.excludeFromGroupDrops,
                    (v) => patchSection('communitySurveys', { excludeFromGroupDrops: v }),
                    'Prevents community survey completions from progressing Group Drop milestone gauges.'
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 3b. Community Surveys Moderation Queue (temp home under Social & Guardrails) */}
          <CommunitySurveysModeration
            isGlobalScope={isGlobalScope}
            selectedPlatform={selectedPlatform}
          />

          {/* 3c. Badge Catalog Manager (profiles, levels, perks, arena, podiums) */}
          <BadgeManagerPanel
            isGlobalScope={isGlobalScope}
            selectedPlatform={selectedPlatform}
          />

          {/* 4. Clean Surveys & Leaderboard Reversals */}
          <div className="glass-card p-4 rounded-xl space-y-3">
            {renderSectionHeader(
              'cleanSurveys',
              'Clean Survey & Reversal Rules',
              'Controls what counts toward Leaderboards & Group Drops, and how late reversals deduct from the current window.'
            )}
            {(isGlobalScope || hasOverride('cleanSurveys')) && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {toggleField(
                    'Exclude Admin Adjustments',
                    cleanSurveys.excludeAdminAdjust,
                    (v) => patchSection('cleanSurveys', { excludeAdminAdjust: v }),
                    'Manual staff ledger credits/adjustments do not inflate leaderboard earnings or clean survey totals.'
                  )}
                  {toggleField(
                    'Exclude Community Surveys',
                    cleanSurveys.excludeCommunitySurveys,
                    (v) => patchSection('cleanSurveys', { excludeCommunitySurveys: v }),
                    'Prevents user-hosted community surveys from counting as clean revenue surveys.'
                  )}
                  {toggleField(
                    'Exclude Screen-Outs',
                    cleanSurveys.excludeScreenouts,
                    (v) => patchSection('cleanSurveys', { excludeScreenouts: v }),
                    'Disqualification/screen-out consolation P does not count as a clean survey completion.'
                  )}
                  {toggleField(
                    'Exclude Failed Quality',
                    cleanSurveys.excludeFailedQuality,
                    (v) => patchSection('cleanSurveys', { excludeFailedQuality: v }),
                    'Excludes submissions that tripped Quality Check heat traps from leaderboard/drop credit.'
                  )}
                  {toggleField(
                    'Subtract Reversals',
                    cleanSurveys.subtractReversals,
                    (v) => patchSection('cleanSurveys', { subtractReversals: v }),
                    'Subtracts 3P chargebacks/reversals from clean survey count and net P earnings.'
                  )}
                  {toggleField(
                    'Deduct in Current Window',
                    cleanSurveys.deductReversalsInCurrentWindow,
                    (v) => patchSection('cleanSurveys', { deductReversalsInCurrentWindow: v }),
                    'Late reversals from a previous settled week deduct against the user’s current active window instead of rewriting settled history.'
                  )}
                  {toggleField(
                    'Allow Negative Private Score',
                    cleanSurveys.allowNegativeWindowScore,
                    (v) => patchSection('cleanSurveys', { allowNegativeWindowScore: v }),
                    'Allows the user’s private scoreboard to show negative net progress (e.g. -1 survey) with an explanation after a reversal.'
                  )}
                  {toggleField(
                    'Hide Negative Publicly',
                    cleanSurveys.hideNegativeFromPublicLeaderboard,
                    (v) => patchSection('cleanSurveys', { hideNegativeFromPublicLeaderboard: v }),
                    'Hides users with negative or zero net-clean totals from public leaderboard rows.'
                  )}
                  {toggleField(
                    'Include Referral Bonus',
                    cleanSurveys.includeReferralBonusInLeaderboard,
                    (v) => patchSection('cleanSurveys', { includeReferralBonusInLeaderboard: v }),
                    'If unchecked, only direct survey completions count toward leaderboard P (keeps podium competition skill/effort-based).'
                  )}
                  {toggleField(
                    'Include Level Rewards',
                    cleanSurveys.includeLevelRewardsInLeaderboard,
                    (v) => patchSection('cleanSurveys', { includeLevelRewardsInLeaderboard: v }),
                    'Include milestone pass P claim rewards in leaderboard net P calculations.'
                  )}
                  {toggleField(
                    'Include Perk Credits',
                    cleanSurveys.includePerkCreditsInLeaderboard,
                    (v) => patchSection('cleanSurveys', { includePerkCreditsInLeaderboard: v }),
                    'Include gift/assignment/loyalty perk P payouts in leaderboard net P calculations.'
                  )}
                </div>
                <div className="max-w-[200px]">
                  {numberField(
                    'Min Clean Survey (Sec)',
                    cleanSurveys.minCleanSurveySeconds,
                    0,
                    3600,
                    (v) => patchSection('cleanSurveys', { minCleanSurveySeconds: v }),
                    'Minimum completion duration in seconds required for a survey to count toward clean leaderboard metrics (0 = no extra floor).'
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 5. Activity Feed & 6. Eligibility */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="glass-card p-4 rounded-xl space-y-3">
              {renderSectionHeader(
                'activityFeed',
                'Activity Feed Thresholds',
                'Event-based ticker display gates (no private or fraud fields).'
              )}
              {(isGlobalScope || hasOverride('activityFeed')) && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    {numberField(
                      'Min Payout Event (P)',
                      activityFeed.minPayoutEventP,
                      0,
                      1_000_000,
                      (v) => patchSection('activityFeed', { minPayoutEventP: v }),
                      'Minimum paid cashout amount (P) before an event emits to the Live Wins ticker. Only triggers when payout status moves to paid (not approved/pending). Default: 500 P. Safe range: 0–1,000,000 P. Higher values reduce noise and hide micro-cashouts.'
                    )}
                    {numberField(
                      'Min Arena Streak',
                      activityFeed.minArenaWinStreak,
                      1,
                      100,
                      (v) => patchSection('activityFeed', { minArenaWinStreak: v }),
                      'Minimum consecutive settled #1 Arena wins needed to trigger a Live Wins streak shout-out. Breaks on non-#1, voided, or held replays. Default: 2 wins. Safe range: 1–100. Higher values keep ticker focused on standout streaks.'
                    )}
                    {numberField(
                      'Min Clean Milestone',
                      activityFeed.minCleanSurveyMilestone,
                      1,
                      1000,
                      (v) => patchSection('activityFeed', { minCleanSurveyMilestone: v }),
                      'Clean survey milestone interval (every Nth net-clean non-onboarding, non-community survey completion) that emits a celebration event. Default: 5 surveys. Safe range: 1–1,000. Lower values increase ticker activity.'
                    )}
                    {numberField(
                      'Feed Delay (Sec)',
                      activityFeed.delaySeconds,
                      0,
                      86_400,
                      (v) => patchSection('activityFeed', { delaySeconds: v }),
                      'Privacy and anti-timing delay in seconds before newly emitted events become visible on the ticker. Default: 60s. Safe range: 0–86,400s (24h). Set higher to obscure exact completion/payout timestamps.'
                    )}
                    {numberField(
                      'Max Items',
                      activityFeed.maxItems,
                      5,
                      200,
                      (v) => patchSection('activityFeed', { maxItems: v }),
                      'Maximum number of recent eligible events returned per Live Wins fetch. Default: 50 items. Safe range: 5–200. Higher values increase payload size and scroll depth.'
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <label className="block">
                      <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                        <span>Handle Display Mode</span>
                        <InfoHint
                          label="Handle display mode info"
                          text="Controls how player handles appear on the Live Wins ticker. Star-Masked (e.g. T***1) protects privacy while keeping momentum personal; Public Username shows full chosen username. Default: Star-Masked. Events always store only the masked handle in the table and honor this mode live on read."
                        />
                      </span>
                      <select
                        value={activityFeed.handleDisplayMode ?? 'masked'}
                        onChange={(e) =>
                          patchSection('activityFeed', {
                            handleDisplayMode: e.target.value as 'masked' | 'public_username',
                          })
                        }
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="masked">Star-Masked (T***1)</option>
                        <option value="public_username">Public Username</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                        <span>Empty Feed State</span>
                        <InfoHint
                          label="Empty feed state info"
                          text="Determines what users see when there are zero eligible visible events (for example right after launch or when all events are delayed). Hide removes the ticker bar completely; Friendly Prompt displays a subtle call-to-action encouraging the first win. Default: Hide."
                        />
                      </span>
                      <select
                        value={activityFeed.emptyStateMode ?? 'hide'}
                        onChange={(e) =>
                          patchSection('activityFeed', {
                            emptyStateMode: e.target.value as 'hide' | 'prompt',
                          })
                        }
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="hide">Hide Ticker</option>
                        <option value="prompt">Show Friendly Prompt</option>
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {toggleField(
                      'Feed Enabled',
                      activityFeed.enabled,
                      (v) => patchSection('activityFeed', { enabled: v }),
                      'Master switch for emitting and serving Live Wins ticker events on this platform. Default: Enabled. Disabling stops both new event emission and public display immediately.'
                    )}
                    {toggleField(
                      'Include Solo Arena Streaks',
                      Boolean(activityFeed.includeSoloInArenaStreak),
                      (v) => patchSection('activityFeed', { includeSoloInArenaStreak: v }),
                      'When off (default), Arena win streaks only count multi-player / 1v1 settled #1 finishes. Turn on to include solo PvE ladder #1 finishes in streak counting. Higher impact on noisy tickers if solo mode is popular.'
                    )}
                    {toggleField(
                      'Include Podium Wins',
                      activityFeed.includePodiumWins,
                      (v) => patchSection('activityFeed', { includePodiumWins: v }),
                      'Broadcast Daily/Weekly/Monthly leaderboard podium winners (ranks 1–3) when windows settle. Default: Enabled. Also filters existing podium rows live on read.'
                    )}
                    {toggleField(
                      'Include Group Drops',
                      activityFeed.includeGroupDrops,
                      (v) => patchSection('activityFeed', { includeGroupDrops: v }),
                      'Broadcast completed Group Drop team bonus payouts to the Live Wins ticker.',
                    )}
                    {toggleField(
                      'Include Friend Vaults',
                      activityFeed.includeFriendVaults,
                      (v) => patchSection('activityFeed', { includeFriendVaults: v }),
                      'Broadcast settled Friend Vault payouts to the Live Wins ticker.',
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="glass-card p-4 rounded-xl space-y-3">
              {renderSectionHeader(
                'eligibility',
                'Social Reward Eligibility',
                'Which risk/review states are disqualified from podium prizes, drops, and vaults.'
              )}
              {(isGlobalScope || hasOverride('eligibility')) && (
                <div className="space-y-2.5 pt-1">
                  {toggleField(
                    'Disqualify Blocked Accounts',
                    eligibility.disqualifyBlocked,
                    (v) => patchSection('eligibility', { disqualifyBlocked: v }),
                    'Excludes suspended/blocked accounts from leaderboards and promotes the next eligible player into podium prizes.'
                  )}
                  {toggleField(
                    'Disqualify Pending Review',
                    eligibility.disqualifyPendingReview,
                    (v) => patchSection('eligibility', { disqualifyPendingReview: v }),
                    'Excludes accounts in High Risk / Pending Review status from public rankings and automatic podium payouts.'
                  )}
                  {toggleField(
                    'Disqualify Watchlist',
                    eligibility.disqualifyWatchlist,
                    (v) => patchSection('eligibility', { disqualifyWatchlist: v }),
                    'Off by default so watchlisted accounts still compete normally while staff monitor or reverse later if needed.'
                  )}
                  {toggleField(
                    'Disqualify Approved Hold',
                    eligibility.disqualifyApprovedHold,
                    (v) => patchSection('eligibility', { disqualifyApprovedHold: v }),
                    'Off by default so accounts with a payout hold keep earning leaderboard spots; staff can investigate before releasing cashouts.'
                  )}
                  <p className="text-[0.65rem] text-gray-500 pt-2">
                    Default lets Watchlist and Approved Hold accounts continue; staff can reverse rewards later if fraud is confirmed.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* 7. Tiered Leaderboards & Podium Prizes */}
          <div className="glass-card p-4 rounded-xl space-y-3">
            {renderSectionHeader(
              'leaderboard',
              'Tiered Leaderboards & Podium Prizes',
              'Net-clean Daily / Weekly / Monthly leaderboards with min qualifiers, podium P/XP/badge rewards, and cumulative All-Time Hall of Fame.'
            )}
            {(isGlobalScope || hasOverride('leaderboard')) && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <label className="block">
                    <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                      <span>Default Period</span>
                      <InfoHint
                        label="Default Leaderboard Period info"
                        text="Period tab pre-selected when users open the Community / Leaderboard view."
                      />
                    </span>
                    <select
                      value={leaderboard.defaultPeriod}
                      onChange={(e) =>
                        patchSection('leaderboard', {
                          defaultPeriod: e.target.value as SocialEconomyConfig['leaderboard']['defaultPeriod'],
                        })
                      }
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    >
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                      <option value="all_time">All-Time</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                      <span>Funding Pool</span>
                      <InfoHint
                        label="Leaderboard Funding Pool info"
                        text="Treasury pool debited when podium cash (P) prizes settle automatically (respects that pool's solvency floor)."
                      />
                    </span>
                    <select
                      value={leaderboard.fundingPool}
                      onChange={(e) =>
                        patchSection('leaderboard', {
                          fundingPool: e.target.value as 'perks' | 'reserve',
                        })
                      }
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    >
                      <option value="perks">Perks Pool</option>
                      <option value="reserve">Reserve Pool</option>
                    </select>
                  </label>
                  {numberField(
                    'Max Public Rows',
                    leaderboard.maxEntries,
                    5,
                    200,
                    (v) => patchSection('leaderboard', { maxEntries: v }),
                    'Maximum ranked rows displayed on public leaderboard snapshots per period.'
                  )}
                  <div className="flex flex-col justify-end gap-1.5">
                    {toggleField(
                      'Auto-Settle Podiums',
                      leaderboard.autoSettlePodiumPrizes,
                      (v) => patchSection('leaderboard', { autoSettlePodiumPrizes: v }),
                      'Automatically freezes rankings and pays podium P/XP/badges once each Daily, Weekly, or Monthly window ends.'
                    )}
                    {toggleField(
                      'Enable All-Time Tab',
                      leaderboard.allTimeEnabled,
                      (v) => patchSection('leaderboard', { allTimeEnabled: v }),
                      'Shows cumulative All-Time Hall of Fame standings (no resets, no automated podium payouts).'
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
                  {(['daily', 'weekly', 'monthly'] as const).map((pKey) => {
                    const pCfg = leaderboard.periods[pKey];
                    const hasOverlap = pCfg.prizes.some((a, i) =>
                      pCfg.prizes.some((b, j) => i !== j && a.rankFrom <= b.rankTo && b.rankFrom <= a.rankTo)
                    );
                    const nextStartRank =
                      pCfg.prizes.length === 0
                        ? 1
                        : Math.min(100, Math.max(...pCfg.prizes.map((br) => br.rankTo)) + 1);
                    const canAddPlace = pCfg.prizes.length < 20 && (pCfg.prizes.length === 0 || Math.max(...pCfg.prizes.map((br) => br.rankTo)) < 100);

                    return (
                      <div key={pKey} className="bg-black/30 border border-white/10 rounded-xl p-3 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold uppercase text-[#00d4ff]">{pKey}</span>
                          {toggleField(
                            'Enabled',
                            pCfg.enabled,
                            (v) => patchLeaderboardPeriod(pKey, { enabled: v }),
                            `Toggles the ${pKey} leaderboard tab and automated settlement.`
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {numberField(
                            'Min Surveys',
                            pCfg.minNetSurveys,
                            0,
                            1000,
                            (v) => patchLeaderboardPeriod(pKey, { minNetSurveys: v }),
                            `Minimum net clean surveys required in this ${pKey} window to qualify for podium prize payouts.`
                          )}
                          {numberField(
                            'Min Clean P',
                            pCfg.minNetEarningsP,
                            0,
                            100000,
                            (v) => patchLeaderboardPeriod(pKey, { minNetEarningsP: v }),
                            `Minimum net clean earnings (P) required in this ${pKey} window so low-activity periods don't over-pay.`
                          )}
                        </div>
                        <div className="space-y-2 pt-2 border-t border-white/10">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[0.55rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                              <span>Podium Brackets</span>
                              <InfoHint
                                label="Podium Brackets info"
                                text="Configure any winning rank or rank range (e.g. #1–#1, #4–#4, or #4–#10). Columns: From Rank, To Rank, Prize P (from Funding Pool), Bonus XP, and optional Badge slug. Safe range: ranks 1–100, up to 20 brackets per period. Removing all brackets disables payouts for this period. Saved brackets auto-sort by rank."
                              />
                            </span>
                            <button
                              type="button"
                              disabled={!canAddPlace}
                              onClick={() => {
                                const next = [
                                  ...pCfg.prizes,
                                  { rankFrom: nextStartRank, rankTo: nextStartRank, prizeP: 0, prizeXp: 0 },
                                ];
                                patchLeaderboardPeriod(pKey, { prizes: next });
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[0.58rem] font-extrabold uppercase tracking-wider bg-[#00d4ff]/15 text-[#00d4ff] border border-[#00d4ff]/35 hover:bg-[#00d4ff]/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                            >
                              <Plus size={11} />
                              Add Place
                            </button>
                          </div>

                          {pCfg.prizes.length === 0 ? (
                            <p className="text-[0.65rem] text-gray-500 italic py-1.5">
                              No podium places configured — click Add Place to set rewards.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,1.4fr)_auto] gap-1 text-[0.52rem] uppercase font-bold text-gray-500 px-0.5">
                                <span>From</span>
                                <span>To</span>
                                <span>P</span>
                                <span>XP</span>
                                <span>Badge</span>
                                <span className="w-6" aria-hidden="true" />
                              </div>
                              {pCfg.prizes.map((br, idx) => {
                                const chestTables =
                                  drops.tables && drops.tables.length > 0
                                    ? drops.tables
                                    : [{ key: 'default', label: 'Mystery Chest' }];
                                const chestQty = Math.max(0, Math.min(5, br.dropCount ?? 0));
                                return (
                                  <div
                                    key={`${pKey}-${idx}`}
                                    className="space-y-1 bg-black/25 rounded-lg p-1.5 border border-white/5"
                                  >
                                    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,1.4fr)_auto] gap-1 items-center">
                                      <NumericInput
                                        min={1}
                                        max={100}
                                        integer
                                        value={br.rankFrom}
                                        label={`${pKey} bracket ${idx + 1} from rank`}
                                        onChangeValue={(nextFrom) => {
                                          const nextTo = Math.max(nextFrom, br.rankTo);
                                          const next = [...pCfg.prizes];
                                          next[idx] = { ...br, rankFrom: nextFrom, rankTo: nextTo };
                                          patchLeaderboardPeriod(pKey, { prizes: next });
                                        }}
                                        title="From rank (1–100)"
                                        className="w-full bg-black/50 border border-white/10 rounded px-1 py-1 text-[0.65rem] text-white tabular-nums outline-none"
                                      />
                                      <NumericInput
                                        min={br.rankFrom}
                                        max={100}
                                        integer
                                        value={br.rankTo}
                                        label={`${pKey} bracket ${idx + 1} to rank`}
                                        onChangeValue={(nextTo) => {
                                          const next = [...pCfg.prizes];
                                          next[idx] = { ...br, rankTo: nextTo };
                                          patchLeaderboardPeriod(pKey, { prizes: next });
                                        }}
                                        title="To rank (must be ≥ From rank)"
                                        className="w-full bg-black/50 border border-white/10 rounded px-1 py-1 text-[0.65rem] text-white tabular-nums outline-none"
                                      />
                                      <NumericInput
                                        min={0}
                                        max={1000000}
                                        integer
                                        value={br.prizeP}
                                        label={`${pKey} bracket ${idx + 1} prize P`}
                                        onChangeValue={(prizeP) => {
                                          const next = [...pCfg.prizes];
                                          next[idx] = { ...br, prizeP };
                                          patchLeaderboardPeriod(pKey, { prizes: next });
                                        }}
                                        title="Prize P"
                                        className="w-full bg-black/50 border border-white/10 rounded px-1 py-1 text-[0.65rem] text-white tabular-nums outline-none"
                                      />
                                      <NumericInput
                                        min={0}
                                        max={100000}
                                        integer
                                        value={br.prizeXp}
                                        label={`${pKey} bracket ${idx + 1} prize XP`}
                                        onChangeValue={(prizeXp) => {
                                          const next = [...pCfg.prizes];
                                          next[idx] = { ...br, prizeXp };
                                          patchLeaderboardPeriod(pKey, { prizes: next });
                                        }}
                                        title="Prize XP"
                                        className="w-full bg-black/50 border border-white/10 rounded px-1 py-1 text-[0.65rem] text-white tabular-nums outline-none"
                                      />
                                      <input
                                        type="text"
                                        value={br.badgeKey ?? ''}
                                        placeholder="badge"
                                        aria-label={`${pKey} bracket ${idx + 1} badge key`}
                                        onChange={(e) => {
                                          const next = [...pCfg.prizes];
                                          const v = e.target.value.trim();
                                          next[idx] = { ...br, ...(v ? { badgeKey: v } : { badgeKey: undefined }) };
                                          patchLeaderboardPeriod(pKey, { prizes: next });
                                        }}
                                        title="Badge key"
                                        className="w-full bg-black/50 border border-white/10 rounded px-1 py-1 text-[0.65rem] text-gray-200 outline-none"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = pCfg.prizes.filter((_, i) => i !== idx);
                                          patchLeaderboardPeriod(pKey, { prizes: next });
                                        }}
                                        aria-label={`Remove ${pKey} rank ${br.rankFrom}${br.rankTo > br.rankFrom ? `-${br.rankTo}` : ''}`}
                                        title="Remove bracket"
                                        className="w-6 h-6 inline-flex items-center justify-center rounded text-gray-400 hover:text-[#eb008b] hover:bg-[#eb008b]/15 transition-colors shrink-0"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </div>
                                    <div className="flex items-center gap-1.5 pt-0.5 text-[0.58rem] text-gray-400">
                                      <span className="inline-flex items-center gap-0.5 font-bold uppercase text-[#ff70c0] shrink-0">
                                        Chests
                                        <InfoHint
                                          label="Podium Mystery Chests"
                                          text="Optional sealed Mystery Chests (0–5) awarded to winners in this rank bracket alongside or instead of P/XP."
                                        />
                                      </span>
                                      <NumericInput
                                        min={0}
                                        max={5}
                                        integer
                                        value={chestQty}
                                        label={`${pKey} bracket ${idx + 1} chest count`}
                                        onChangeValue={(nextQty) => {
                                          const next = [...pCfg.prizes];
                                          next[idx] = {
                                            ...br,
                                            dropCount: nextQty > 0 ? nextQty : undefined,
                                            dropTableKey: nextQty > 0 ? br.dropTableKey || 'default' : undefined,
                                          };
                                          patchLeaderboardPeriod(pKey, { prizes: next });
                                        }}
                                        title="Mystery Chest count (0–5)"
                                        className="w-11 bg-black/50 border border-white/10 rounded px-1.5 py-0.5 text-[0.62rem] text-white tabular-nums outline-none"
                                      />
                                      <select
                                        disabled={chestQty <= 0}
                                        value={br.dropTableKey ?? 'default'}
                                        aria-label={`${pKey} bracket ${idx + 1} chest table`}
                                        onChange={(e) => {
                                          const next = [...pCfg.prizes];
                                          next[idx] = { ...br, dropTableKey: e.target.value };
                                          patchLeaderboardPeriod(pKey, { prizes: next });
                                        }}
                                        title="Chest Drop Table"
                                        className="flex-1 min-w-0 bg-black/50 border border-white/10 rounded px-1.5 py-0.5 text-[0.62rem] text-gray-200 outline-none disabled:opacity-40"
                                      >
                                        {chestTables.map((t) => (
                                          <option key={t.key} value={t.key}>
                                            {t.label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {hasOverlap && (
                            <p className="text-[0.6rem] text-amber-300 leading-snug">
                              Warning: overlapping rank ranges detected. First matching bracket wins at settlement.
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 8. Mystery / Chance Reward Drops */}
          <DropsConfigPanel
            isGlobalScope={isGlobalScope}
            selectedPlatform={selectedPlatform}
            overridden={hasOverride('drops')}
            drops={drops}
            onToggleOverride={() => toggleOverride('drops')}
            onPatch={(patch) => patchSection('drops', patch)}
          />

          {/* 9. Community Survey Goals (Group Drops) */}
          <GroupDropsConfigPanel
            isGlobalScope={isGlobalScope}
            selectedPlatform={selectedPlatform}
            overridden={hasOverride('groupDrops')}
            groupDrops={groupDrops}
            dropTables={drops.tables ?? []}
            onToggleOverride={() => toggleOverride('groupDrops')}
            onPatch={(patch) => patchSection('groupDrops', patch)}
          />

          {/* 10. Friends Graph, Two-Way Referral Streaks, Friend Vaults & Nudges */}
          <FriendsVaultsConfigPanel
            isGlobalScope={isGlobalScope}
            selectedPlatform={selectedPlatform}
            cadences={cadences}
            friends={friends}
            friendStreaks={friendStreaks}
            friendVaults={friendVaults}
            nudges={nudges}
            overriddenFriends={hasOverride('friends')}
            overriddenStreaks={hasOverride('friendStreaks')}
            overriddenVaults={hasOverride('friendVaults')}
            overriddenNudges={hasOverride('nudges')}
            dropTables={drops.tables ?? []}
            onToggleOverride={(section) => toggleOverride(section)}
            onPatchFriends={(patch) => patchSection('friends', patch)}
            onPatchStreaks={(patch) => patchSection('friendStreaks', patch)}
            onPatchVaults={(patch) => patchSection('friendVaults', patch)}
            onPatchNudges={(patch) => patchSection('nudges', patch)}
          />
        </div>
      )}
    </div>
  );
}
