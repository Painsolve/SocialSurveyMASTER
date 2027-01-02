export type PlatformId = string;

export type StaffRole = 'super_admin' | 'platform_admin' | 'maintainer' | 'support';

export type DisplayType = 'display' | 'disabled' | 'hidden';

export interface FeatureSettings {
  type: DisplayType;
  unlockRequirement?: string;
}

export type DisplaySettingsMap = Record<string, FeatureSettings>;

export interface BoostScheduleRule {
  enabled: boolean;
  dayOfWeek?: number; // 0 = Sun, 1 = Mon, ... 6 = Sat (or null/undefined for always)
  pct: number;
  label: string;
  minLevel?: number;
}

export type ThirdPartyProviderId = 'cpx' | 'bitlabs' | 'inbrain' | 'pollfish';

export interface ThirdPartyXpPair {
  successXp: number;
  screenoutXp: number;
}

export interface ThirdPartyXpConfig extends ThirdPartyXpPair {
  providers?: Partial<Record<ThirdPartyProviderId, Partial<ThirdPartyXpPair>>>;
}

export interface PlatformRatesConfig {
  defaultBoostPct: number;
  boostSchedule?: BoostScheduleRule | null;
  referralPct: number;
  payoutMinimums: {
    paypal: number;
    bank: number;
    crypto: number;
  };
  thirdPartyXp?: ThirdPartyXpConfig;
}

export interface SocialCadenceConfig {
  timezone: string; // IANA timezone, e.g. 'Europe/London'
  dailyResetHour: number; // 0-23
  dailyResetMinute: number; // 0-59
  weeklyResetDayOfWeek: number; // 0=Sun .. 6=Sat
  weeklyResetHour: number; // 0-23
  weeklyResetMinute: number; // 0-59
  monthlyResetDayOfMonth: number; // 1-28
  monthlyResetHour: number; // 0-23
  monthlyResetMinute: number; // 0-59
  friendStreakSettlementDayOfWeek: number; // 0=Sun .. 6=Sat
  friendStreakSettlementHour: number; // 0-23
  friendStreakSettlementMinute: number; // 0-59
  friendVaultSettlementDayOfWeek: number; // 0=Sun .. 6=Sat
  friendVaultSettlementHour: number; // 0-23
  friendVaultSettlementMinute: number; // 0-59
}

export interface SocialPoolFloorsConfig {
  perks: number;
  booster: number;
  referrals: number;
  reserve: number;
}

export interface SocialStackingCeilingsConfig {
  maxTotalBoostPct: number;
  maxReferralBonusPct: number;
  maxWeeklyPairBonusP: number;
  maxDailyUserSocialBonusP: number;
  maxWeeklyUserSocialBonusP: number;
  minPoolFloorsP: SocialPoolFloorsConfig;
}

export interface SocialCleanSurveyConfig {
  excludeAdminAdjust: boolean;
  excludeCommunitySurveys: boolean;
  excludeScreenouts: boolean;
  excludeFailedQuality: boolean;
  subtractReversals: boolean;
  deductReversalsInCurrentWindow: boolean;
  allowNegativeWindowScore: boolean;
  hideNegativeFromPublicLeaderboard: boolean;
  includeReferralBonusInLeaderboard: boolean;
  includeLevelRewardsInLeaderboard: boolean;
  includePerkCreditsInLeaderboard: boolean;
  minCleanSurveySeconds: number;
}

export interface SocialCommunitySurveyConfig {
  freeXp: number;
  paidBoostedXp: number;
  dailyXpCap: number;
  weeklyXpCap: number;
  dailyCompletionXpCap: number;
  cooldownMinutes: number;
  maxRewardedPerHostPerDay: number;
  maxRewardedPerHostTotal: number;
  allowSubmitWhenCapped: boolean;
  silentCapEnforcement: boolean;
  excludeFromLeaderboards: boolean;
  excludeFromGroupDrops: boolean;
  freeHostQuotaPerWeek: number;
  paidHostMinSpendP: number;
  blockExternalUrls: boolean;
  minHostLevel: number;
  boostRevenuePool: 'perks' | 'reserve' | 'surveys';
  autoHideFlagThreshold: number;
  maxQuestionsFree: number;
  maxQuestionsBoosted: number;
  maxResponsesFree: number;
  maxResponsesBoosted: number;
}

export type CommunitySurveyModerationStatus = 'active' | 'flagged' | 'hidden' | 'removed';
export type CommunitySurveyFlagReason = 'spam' | 'phishing' | 'inappropriate' | 'harassment' | 'other';

export interface CommunitySurveyQuestionInput {
  questionText: string;
  answerFormat: InternalSurveyAnswerFormat;
  options?: string[];
}

export interface CommunitySurveyHostQuotaDto {
  eligibleToHost: boolean;
  ineligibleReason: string | null;
  minHostLevel: number;
  userLevel: number;
  freeHostQuotaPerWeek: number;
  freeHostedThisWeek: number;
  freeQuotaRemaining: number;
  paidHostMinSpendP: number;
  boostRevenuePool: 'perks' | 'reserve' | 'surveys';
  maxQuestionsFree: number;
  maxQuestionsBoosted: number;
  maxResponsesFree: number;
  maxResponsesBoosted: number;
  freeXp: number;
  paidBoostedXp: number;
  blockExternalUrls: boolean;
  silentCapEnforcement: boolean;
  allowSubmitWhenCapped: boolean;
  capNotice: string | null;
}

export interface CommunitySurveySummaryDto {
  id: string;
  title: string;
  description: string;
  isBoosted: boolean;
  hostUsername: string;
  hostHandleMasked: string;
  hostPublicProfileEnabled?: boolean;
  isMine: boolean;
  xpRewardPreview: number | null;
  questionCount: number;
  estimatedMinutes: number;
  completionsCount: number;
  quota: number | null;
  hasCompleted: boolean;
  hasFlagged: boolean;
  moderationStatus: CommunitySurveyModerationStatus;
  createdAt: string;
}

export interface CommunitySurveyDetailDto extends CommunitySurveySummaryDto {
  questions: Array<{
    id: string;
    sortOrder: number;
    questionText: string;
    answerFormat: InternalSurveyAnswerFormat;
    options: string[];
  }>;
}

export interface CommunitySurveyMineDto extends CommunitySurveySummaryDto {
  isActive: boolean;
  hostSpendP: number;
  moderationNote: string | null;
  results: Array<{
    questionId: string;
    questionText: string;
    answerFormat: InternalSurveyAnswerFormat;
    totalAnswers: number;
    optionCounts: Array<{ option: string; count: number; pct: number }>;
    recentTextAnswers: string[];
  }>;
}

export interface AdminCommunitySurveyDto {
  id: string;
  platformId: string;
  title: string;
  description: string;
  isBoosted: boolean;
  hostSpendP: number;
  isActive: boolean;
  moderationStatus: CommunitySurveyModerationStatus;
  moderationNote: string | null;
  moderatedBy: string | null;
  moderatedAt: string | null;
  hostNotifiedAt: string | null;
  flagCount: number;
  completionsCount: number;
  questionCount: number;
  createdAt: string;
  host: {
    id: string;
    username: string | null;
    level: number;
    status: string;
    riskStatus: string;
    reviewStatus: string;
  };
  flags: Array<{
    id: string;
    reporterUsername: string | null;
    reason: CommunitySurveyFlagReason;
    details: string;
    status: 'open' | 'dismissed' | 'actioned';
    createdAt: string;
  }>;
}

export type ActivityFeedHandleDisplayMode = 'masked' | 'public_username';
export type ActivityFeedEmptyStateMode = 'hide' | 'prompt';

export type ActivityFeedEventType =
  | 'survey_milestone'
  | 'payout_paid'
  | 'arena_streak'
  | 'leaderboard_podium'
  | 'group_drop_win'
  | 'friend_vault_win'
  | 'drop_win'
  | 'friend_streak';

export interface ActivityFeedItemDto {
  id: string;
  eventType: ActivityFeedEventType;
  actorHandle: string;
  amountP: number | null;
  amountXp: number | null;
  metricValue: number | null;
  label: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
  isMine: boolean;
}

export interface ActivityFeedResponseDto {
  enabled: boolean;
  emptyStateMode: ActivityFeedEmptyStateMode;
  handleDisplayMode: ActivityFeedHandleDisplayMode;
  delaySeconds: number;
  maxItems: number;
  items: ActivityFeedItemDto[];
}

export interface SocialActivityFeedConfig {
  enabled: boolean;
  minPayoutEventP: number;
  minArenaWinStreak: number;
  minCleanSurveyMilestone: number;
  delaySeconds: number;
  maxItems: number;
  handleDisplayMode: ActivityFeedHandleDisplayMode;
  emptyStateMode: ActivityFeedEmptyStateMode;
  includeSoloInArenaStreak: boolean;
  includePodiumWins: boolean;
  includeGroupDrops: boolean;
  includeFriendVaults: boolean;
}

export interface SocialEligibilityConfig {
  disqualifyBlocked: boolean;
  disqualifyPendingReview: boolean;
  disqualifyWatchlist: boolean;
  disqualifyApprovedHold: boolean;
}

export type LeaderboardPeriod = 'daily' | 'weekly' | 'monthly' | 'all_time';

export type SettleableLeaderboardPeriod = 'daily' | 'weekly' | 'monthly';

export interface LeaderboardPrizeBracket {
  rankFrom: number;
  rankTo: number;
  prizeP: number;
  prizeXp: number;
  dropTableKey?: string;
  dropCount?: number;
  badgeKey?: string;
}

export interface LeaderboardPeriodConfig {
  enabled: boolean;
  minNetSurveys: number;
  minNetEarningsP: number;
  prizes: LeaderboardPrizeBracket[];
}

export interface SocialLeaderboardConfig {
  defaultPeriod: LeaderboardPeriod;
  fundingPool: 'perks' | 'reserve';
  autoSettlePodiumPrizes: boolean;
  maxEntries: number;
  allTimeEnabled: boolean;
  periods: Record<SettleableLeaderboardPeriod, LeaderboardPeriodConfig>;
}

export type DropRewardType =
  | 'bonus_p'
  | 'bonus_xp'
  | 'boost_24h'
  | 'fee_free_payout_voucher'
  | 'streak_shield'
  | 'arena_ticket';

export type DropSourceType =
  | 'level_reward'
  | 'perk_claim'
  | 'admin_grant'
  | 'arena_win'
  | 'leaderboard_podium'
  | 'group_drop'
  | 'friend_vault';

export type DropRarity = 'common' | 'uncommon' | 'rare' | 'epic';

export type DropFloorFallbackMode = 'pay_full_then_pause' | 'reroll_non_cash' | 'partial_or_zero';

export interface DropRewardItem {
  rewardType: DropRewardType;
  value: number;
  durationHours?: number;
  label?: string;
}

export interface DropTableEntry {
  key: string;
  label: string;
  rewardType: DropRewardType;
  value: number;
  durationHours?: number;
  bonusRewards?: DropRewardItem[];
  weight: number;
  rarity: DropRarity;
  enabled: boolean;
  announceInFeed?: boolean;
}

export interface DropTableDefinition {
  key: string;
  label: string;
  description?: string;
  enabled: boolean;
  fundingPool?: 'perks' | 'reserve';
  entries: DropTableEntry[];
}

export interface SocialDropsConfig {
  enabled: boolean;
  fundingPool: 'perks' | 'reserve';
  floorFallbackMode: DropFloorFallbackMode;
  fallbackXp: number;
  maxDropsPerUserPerDay: number;
  maxDropsPerUserPerWeek: number;
  emitToActivityFeed: boolean;
  minFeedPayoutP: number;
  entries: DropTableEntry[];
  tables?: DropTableDefinition[];
}

export interface DropAwardedItem {
  rewardType: DropRewardType;
  label: string;
  requestedValue: number;
  awardedValue: number;
  durationHours?: number;
  inventoryItemId?: string | null;
  ledgerTxId?: string | null;
}

export interface DropRollResult {
  entryKey: string;
  label: string;
  rewardType: DropRewardType;
  rarity: DropRarity;
  requestedValue: number;
  awardedValue: number;
  durationHours?: number;
  tableKey?: string;
  tableLabel?: string;
  awardedItems?: DropAwardedItem[];
  cappedReasons: string[];
  fallbackUsed: boolean;
  poolBreachedFloor: boolean;
  inventoryItemId?: string | null;
  ledgerTxId?: string | null;
  rolledAt: string;
}

export interface DropGrantDto {
  id: string;
  tableKey: string;
  sourceType: DropSourceType;
  sourceRefId: string | null;
  status: 'sealed' | 'opened' | 'expired' | 'revoked';
  note: string | null;
  rollResult: DropRollResult | null;
  expiresAt: string | null;
  openedAt: string | null;
  createdAt: string;
}

export interface UserInventoryItemDto {
  id: string;
  itemType: 'boost_24h' | 'fee_free_payout_voucher' | 'streak_shield' | 'arena_ticket';
  label: string;
  valueNum: number;
  quantity: number;
  remainingUses: number;
  status: 'active' | 'consumed' | 'expired' | 'revoked';
  activatedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface UserDropTablePreviewDto {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  entries: Array<{
    key: string;
    label: string;
    rarity: DropRarity;
    weight: number;
    probabilityPct: number;
    rewards: DropRewardItem[];
  }>;
}

export interface UserDropsSummaryDto {
  enabled: boolean;
  pausedBelowFloor: boolean;
  dailyOpened: number;
  dailyCap: number;
  weeklyOpened: number;
  weeklyCap: number;
  sealedChests: DropGrantDto[];
  recentOpened: DropGrantDto[];
  inventory: UserInventoryItemDto[];
  activeBoostItem: UserInventoryItemDto | null;
  tablePreviews: Record<string, UserDropTablePreviewDto>;
}

export interface DropAuditLogDto {
  id: string;
  grantId: string;
  userId: string;
  username: string | null;
  tableKey: string;
  sourceType: string;
  action: string;
  rolledEntryKey: string | null;
  rewardType: string | null;
  requestedValue: number | null;
  awardedValue: number | null;
  cappedReasons: string[];
  poolBalanceAfterP: number | null;
  rngTicket: number | null;
  createdAt: string;
}

export type GroupDropEligibleMode = 'contributors_only' | 'all_eligible';

export interface SocialGroupDropConfig {
  enabled: boolean;
  targetCleanSurveys: number;
  boostPct: number;
  boostDurationHours: number;
  eligibleMode: GroupDropEligibleMode;
  minUserContributions: number;
  bonusChestTableKey: string | null;
  bonusChestCount: number;
  cooldownHoursAfterBoost: number;
}

export interface GroupDropCycleDto {
  id: string;
  cycleNumber: number;
  status: 'active' | 'boost_live' | 'completed';
  targetCleanSurveys: number;
  currentCleanSurveys: number;
  progressPct: number;
  boostPct: number;
  boostDurationHours: number;
  boostStartsAt: string | null;
  boostEndsAt: string | null;
  eligibleMode: GroupDropEligibleMode;
  minUserContributions: number;
  completedAt: string | null;
  createdAt: string;
}

export interface UserGroupDropsSummaryDto {
  enabled: boolean;
  activeCycle: GroupDropCycleDto | null;
  cooldownUntil: string | null;
  boostActiveForUser: boolean;
  boostPctForUser: number;
  boostEndsAt: string | null;
  pausedBelowFloor: boolean;
  userContributionsInCycle: number;
  userQualified: boolean;
  recentCycles: GroupDropCycleDto[];
}

export type BadgeTier = 'bronze' | 'silver' | 'gold' | 'mythic';
export type BadgeSourceType =
  | 'streak'
  | 'percentile'
  | 'podium'
  | 'group_drop'
  | 'level'
  | 'perk'
  | 'arena'
  | 'custom';

export type BadgeWindow = 'lifetime' | 'rolling_7d' | 'rolling_30d';
export type BadgePercentileMetric = 'earnings' | 'surveys';
export type BadgeCutoffRounding = 'ceil' | 'floor';

export interface BadgeRules {
  window?: BadgeWindow;
  percentilePct?: number;
  metric?: BadgePercentileMetric;
  minPoolSize?: number;
  minSurveys?: number;
  rounding?: BadgeCutoffRounding;
  matchAnyPodium?: boolean;
}

export interface BadgeDefinitionDto {
  id: string;
  badgeKey: string;
  tier: BadgeTier;
  title: string;
  description: string;
  sourceType: BadgeSourceType;
  target: number;
  rules: BadgeRules;
  isActive: boolean;
  sortOrder: number;
  earnedCount: number;
  isBuiltIn: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicBadgeDto {
  badgeKey: string;
  tier: BadgeTier;
  title: string;
  description: string;
  sourceType: BadgeSourceType;
  awardedAt: string;
}

export interface UserBadgeCatalogItemDto {
  badgeKey: string;
  tier: BadgeTier;
  title: string;
  description: string;
  sourceType: BadgeSourceType;
  earned: boolean;
  awardedAt: string | null;
  progressCurrent: number;
  progressTarget: number;
}

export interface PublicProfileDto {
  username: string;
  level: number;
  rankTitle: string;
  memberSince: string;
  bio: string | null;
  publicProfileEnabled: boolean;
  featuredBadgeKey: string | null;
  topPercentileLabel: string | null;
  stats: {
    cleanSurveysCompleted: number;
    communitySurveysHosted: number;
    podiumFinishes: number;
  };
  badges: PublicBadgeDto[];
  isCurrentUser: boolean;
}

export interface SocialFriendsConfig {
  enabled: boolean;
  maxActiveFriends: number;
  maxPendingOutgoing: number;
  inviteLinkEnabled: boolean;
  inviteLinkDefaultMaxUses: number;
  inviteLinkExpiresHours: number;
  declineCooldownHours: number;
  maxRequestsPerDay: number;
}

export interface FriendStreakTierConfig {
  minWeek: number;
  bonusMultiplierPct: number;
}

export interface SocialFriendStreaksConfig {
  enabled: boolean;
  requireReferralLink: boolean;
  minSurveysPerUserPerWeek: number;
  bonusPerUserP: number;
  bonusPerUserXp: number;
  fundingPool: 'referrals' | 'perks' | 'reserve';
  badgeKey: string | null;
  autoSettle: boolean;
  resetStreakOnSkip: boolean;
  streakMultiplierTiers: FriendStreakTierConfig[];
  replaceSignupBonus: boolean;
}

export interface SocialFriendVaultsConfig {
  enabled: boolean;
  minMembers: number;
  maxMembers: number;
  maxActiveVaultsPerOwner: number;
  maxTotalVaultMemberships: number;
  allowMultipleVaultsTogether: boolean;
  maxSharedVaultsPerPair: number;
  minSurveysPerMemberPerWeek: number;
  baseVaultBonusP: number;
  baseVaultBonusXp: number;
  perExtraMemberBonusP: number;
  boostPctReward: number;
  boostDurationHours: number;
  dropTableKey: string | null;
  badgeKey: string | null;
  fundingPool: 'perks' | 'referrals' | 'reserve';
  requireAllMembersClean: boolean;
  autoSettle: boolean;
}

export interface SocialNudgesConfig {
  enabled: boolean;
  maxVisiblePerSession: number;
  snoozeHoursDefault: number;
  showStreakNudge: boolean;
  showVaultNudge: boolean;
  nearUnlockSurveysRemaining: number;
}

export interface SocialEconomyConfig {
  cadences: SocialCadenceConfig;
  ceilings: SocialStackingCeilingsConfig;
  cleanSurveys: SocialCleanSurveyConfig;
  communitySurveys: SocialCommunitySurveyConfig;
  activityFeed: SocialActivityFeedConfig;
  eligibility: SocialEligibilityConfig;
  leaderboard: SocialLeaderboardConfig;
  drops: SocialDropsConfig;
  groupDrops: SocialGroupDropConfig;
  friends: SocialFriendsConfig;
  friendStreaks: SocialFriendStreaksConfig;
  friendVaults: SocialFriendVaultsConfig;
  nudges: SocialNudgesConfig;
}

export interface SparseSocialEconomyConfig {
  cadences?: Partial<SocialCadenceConfig>;
  ceilings?: Omit<Partial<SocialStackingCeilingsConfig>, 'minPoolFloorsP'> & {
    minPoolFloorsP?: Partial<SocialPoolFloorsConfig>;
  };
  cleanSurveys?: Partial<SocialCleanSurveyConfig>;
  communitySurveys?: Partial<SocialCommunitySurveyConfig>;
  activityFeed?: Partial<SocialActivityFeedConfig>;
  eligibility?: Partial<SocialEligibilityConfig>;
  leaderboard?: Omit<Partial<SocialLeaderboardConfig>, 'periods'> & {
    periods?: Partial<Record<SettleableLeaderboardPeriod, Partial<LeaderboardPeriodConfig>>>;
  };
  drops?: Partial<SocialDropsConfig>;
  groupDrops?: Partial<SocialGroupDropConfig>;
  friends?: Partial<SocialFriendsConfig>;
  friendStreaks?: Partial<SocialFriendStreaksConfig>;
  friendVaults?: Partial<SocialFriendVaultsConfig>;
  nudges?: Partial<SocialNudgesConfig>;
}

export interface LeaderboardPodiumAwardDto {
  rank: number;
  userId: string;
  username: string;
  publicProfileEnabled?: boolean;
  netEarningsP: number;
  netSurveysCompleted: number;
  awardedP: number;
  awardedXp: number;
  dropTableKey?: string | null;
  awardedDropCount?: number;
  badgeKey: string | null;
  cappedReasons: string[];
  windowStartIso: string;
  windowEndIso: string;
  settledAt: string;
}

export interface LeaderboardEntryDto {
  rank: number;
  username: string;
  earnings: string;
  lifetimeEarnings: number;
  netEarningsP: number;
  currentBalance?: number;
  surveysCompleted: number;
  level: number;
  xp: number;
  isUser: boolean;
  publicProfileEnabled?: boolean;
  prizePreview?: {
    prizeP: number;
    prizeXp: number;
    dropTableKey?: string;
    dropCount?: number;
    badgeKey?: string;
  };
}

export interface LeaderboardResponseDto {
  period: LeaderboardPeriod;
  defaultPeriod: LeaderboardPeriod;
  enabledPeriods: LeaderboardPeriod[];
  window: {
    startIso: string | null;
    endIso: string | null;
    nextResetIso: string | null;
    timezone: string;
  };
  minQualifiers: {
    minNetSurveys: number;
    minNetEarningsP: number;
  };
  prizeBrackets: LeaderboardPrizeBracket[];
  fundingPool: 'perks' | 'reserve';
  userRank: {
    global: string;
    weekly: string;
    lifetimeEarnings: string;
    surveysCompleted: number;
    ratio: string;
    netEarningsP: number;
    netSurveysCompleted: number;
    reversalsCount: number;
    reversalsTotalP: number;
    eligible: boolean;
    ineligibilityReasons: string[];
    negativeScoreExplanation: string | null;
  };
  entries: LeaderboardEntryDto[];
  previousWinners: LeaderboardPodiumAwardDto[];
}

export interface ConfigValues {
  features: DisplaySettingsMap;
  rates: PlatformRatesConfig;
  social: SocialEconomyConfig;
}

export interface UserOverridesPayload {
  boostPct?: number | null;
  displaySettings?: DisplaySettingsMap;
  payoutMinOverride?: Partial<{
    paypal: number;
    bank: number;
    crypto: number;
  }>;
  reason?: string;
  expiresAt?: string | null;
}

export interface ResolvedBoost {
  pct: number;
  label: string;
  source: 'global' | 'platform' | 'platform_schedule' | 'user_override';
  globalDefaultPct: number;
  platformDefaultPct: number;
}

export interface ResolvedUserConfig {
  boost: ResolvedBoost;
  displaySettings: DisplaySettingsMap;
  rates: {
    referralPct: number;
    payoutMinimums: {
      paypal: number;
      bank: number;
      crypto: number;
    };
    thirdPartyXp?: ThirdPartyXpConfig;
  };
  social: SocialEconomyConfig;
}

export interface AnnotatedConfigField<T> {
  value: T;
  source: 'global' | 'platform' | 'platform_schedule' | 'user_override';
  globalValue: T;
  platformValue?: T;
  overrideValue?: T;
}

export interface StaffClaims {
  sub: string;
  email: string;
  displayName: string;
  role: StaffRole;
  assignedPlatforms: string[];
  type: 'staff';
  iat?: number;
  iatMs?: number;
  exp: number;
}

export interface UserClaims {
  sub: string;
  platformId: string;
  username: string;
  type: 'user';
  iat?: number;
  iatMs?: number;
  exp: number;
}

export type PerkType = 'assignment' | 'milestone' | 'loyalty' | 'simple' | 'gift';

export type PerkIconKey = 'target' | 'calendar' | 'zap' | 'gift' | 'trophy';

export type PerkCriterionMetric =
  | 'total_earned'
  | 'surveys_completed'
  | 'survey_screenouts'
  | 'perks_claimed'
  | 'referrals_count'
  | 'membership_days'
  | 'user_level'
  | 'chat_messages'
  | 'profile_completeness'
  | 'arena_matches_played'
  | 'arena_matches_settled'
  | 'arena_unique_formats'
  | 'arena_wins'
  | 'arena_podium_finishes'
  | 'arena_prizes_won_p'
  | 'arena_xp_won'
  | 'arena_best_score'
  | 'arena_peak_multiplier'
  | 'arena_max_chain'
  | 'arena_tiles_cleared'
  | 'arena_move_accuracy_pct';

export type PerkCriterionScope = 'since_perk_start' | 'lifetime';

export interface PerkCriterionDefinition {
  type: 'money' | 'time' | 'action' | 'count';
  metric: PerkCriterionMetric;
  scope?: PerkCriterionScope;
  target: number;
  label: string;
  unit?: string;
  requireCleanReplay?: boolean;
}

export interface PerkCriterionEvaluated extends PerkCriterionDefinition {
  current: number;
  completed: boolean;
}

export interface LoyaltyConfig {
  targetDays: number;
  mode: 'consecutive_streak' | 'total_active_days';
  label: string;
}

export interface PerkOptionDefinition {
  id: string;
  label: string;
  value: string;
}

export interface PerkEligibilityRules {
  minLevel?: number;
}

export type PlatformAccessMode = 'strict_gateway' | 'browser_origin_fallback';

export type RiskStatus = 'clear' | 'watchlist' | 'high_risk' | 'blocked';

export type FraudReviewStatus =
  | 'none'
  | 'pending_review'
  | 'approved'
  | 'approved_hold'
  | 'confirmed_blocked'
  | 'cleared'
  | 'whitelisted';

export type ClusterFreezeMode = 'off' | 'device_only' | 'ip_and_device';

export interface FraudPolicyConfig {
  clusterFreezeMode: ClusterFreezeMode;
  freezeOnReferralOverlap: boolean;
  profileSimilarityEnabled: boolean;
  autoBlockScoreThreshold: number;
  updatedAt?: string;
  updatedBy?: string;
}

export type SecurityEventType =
  | 'register'
  | 'login_success'
  | 'login_failed'
  | 'survey_complete'
  | 'perk_claim'
  | 'payout_request'
  | 'profile_update'
  | 'battle_action';

export type FraudSignalSource = 'auth' | 'survey' | 'referral' | 'payout' | 'battle' | 'profile';

export type FraudSignalSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface StructuredDemographics {
  countryCode: string;
  postalPrefix: string;
  birthYear: number | null;
  gender: string;
  language: string;
  educationLevel: string;
  employmentStatus: string;
  industry: string;
  householdIncomeBand: string;
  householdSize: number | null;
  hasChildren: boolean | null;
  interests: string[];
  // Backward-compatible aliases
  income: string;
  hobbies: string[];
  profileUpdatedAt: string | null;
}

export interface SurveyTargetingRules {
  countries?: string[];
  minAge?: number;
  maxAge?: number;
  genders?: string[];
  employmentStatuses?: string[];
  minProfileCompleteness?: number;
  maxRiskScore?: number;
  preferredInterests?: string[];
}

export type LevelFeatureLockedMode = 'disabled' | 'hidden';
export type LevelRewardType = 'currency' | 'xp' | 'perk' | 'drop' | 'badge';
export type LevelRewardGrantMode = 'auto_grant' | 'manual_claim';

export interface LevelFeatureUnlockRule {
  featureKey: string;
  lockedMode: LevelFeatureLockedMode;
  label?: string;
}

export interface LevelRewardDefinition {
  id: string;
  type: LevelRewardType;
  amount: number;
  perkId?: string;
  dropTableKey?: string;
  badgeKey?: string;
  title: string;
  grantMode: LevelRewardGrantMode;
}

export interface LevelRateBonuses {
  boostPctBonus?: number;
  referralPctBonus?: number;
  payoutMinDiscountPct?: number;
}

export interface PlatformLevelConfig {
  platformId: string;
  isEnabled: boolean;
  curveBaseXp: number;
  curveGrowthFactor: number;
  updatedAt?: string;
}

export interface LevelDefinition {
  id: string;
  platformId: string;
  levelNumber: number;
  title: string;
  xpRequiredOverride: number | null;
  featureUnlocks: LevelFeatureUnlockRule[];
  rewards: LevelRewardDefinition[];
  rateBonuses: LevelRateBonuses;
}

export interface UserLevelProgress {
  level: number;
  tierTitle: string;
  totalXp: number;
  currentLevelXp: number;
  nextLevelXp: number;
  xpIntoLevel: number;
  xpNeededForNext: number;
  progressPct: number;
  levelsEnabled: boolean;
}

export type InternalSurveyScope = 'global' | 'platform' | 'user';
export type InternalSurveyQuestionType = 'screener' | 'regular' | 'quality_check';
export type InternalSurveyAnswerFormat = 'single_choice' | 'text';
export type InternalSurveyOutcome = 'completed' | 'screened_out' | 'failed_quality';

export interface InternalSurveyQuestionInput {
  id?: string;
  questionText: string;
  questionType: InternalSurveyQuestionType;
  answerFormat: InternalSurveyAnswerFormat;
  options: string[];
  expectedAnswers: string[];
  qualityWeight?: number;
}

export interface InternalSurveyUserQuestion {
  id: string;
  sortOrder: number;
  questionText: string;
  phase: 'screener' | 'main';
  answerFormat: InternalSurveyAnswerFormat;
  options: string[];
}

export interface InternalSurveySummary {
  id: string;
  scope: InternalSurveyScope;
  title: string;
  description: string;
  rewardP: number;
  baseRewardP?: number;
  boostPct?: number;
  rewardXp: number;
  estimatedMinutes: number;
  quota: number | null;
  completionsCount: number;
  remainingQuota: number | null;
  expiresAt: string | null;
  questionCount: number;
  hasScreener: boolean;
  isOnboarding?: boolean;
  createdAt: string;
}

export interface InternalSurveyDetail extends InternalSurveySummary {
  questions: InternalSurveyUserQuestion[];
}

export interface InternalSurveyStepCheckResult {
  terminated: boolean;
  outcome?: InternalSurveyOutcome;
  message?: string;
  creditedReward?: number;
  creditedExp?: number;
  balance?: number;
  xp?: number;
  level?: number;
}

export interface AdminInternalSurveyQuestion {
  id: string;
  sortOrder: number;
  questionText: string;
  questionType: InternalSurveyQuestionType;
  answerFormat: InternalSurveyAnswerFormat;
  options: string[];
  expectedAnswers: string[];
  qualityWeight: number;
}

export interface AdminInternalSurvey {
  id: string;
  platformId: string | null;
  scope: InternalSurveyScope;
  targetUserId: string | null;
  targetUsername?: string | null;
  targetEmail?: string | null;
  title: string;
  description: string;
  rewardP: number;
  rewardXp: number;
  screenoutRewardP: number;
  screenoutRewardXp: number;
  screenoutMinPct: number;
  estimatedMinutes: number;
  quota: number | null;
  completionsCount: number;
  qualityThreshold: number;
  screenedOutCount: number;
  failedQualityCount: number;
  expiresAt: string | null;
  isActive: boolean;
  isOnboarding?: boolean;
  onboardingProfileMapping?: Record<string, string>;
  createdBy: string | null;
  createdAt: string;
  questions: AdminInternalSurveyQuestion[];
}

export interface AdminInternalSurveyResponseEntry {
  id: string;
  userId: string;
  platformId: string;
  username: string;
  email: string;
  outcome: InternalSurveyOutcome;
  qualityScore: number;
  rewardCredited: number;
  xpCredited: number;
  answers: Record<string, string>;
  createdAt: string;
}

export interface AdminInternalSurveyResponses {
  survey: AdminInternalSurvey;
  questionBreakdown: Array<{
    questionId: string;
    questionText: string;
    questionType: InternalSurveyQuestionType;
    answerFormat: InternalSurveyAnswerFormat;
    qualityWeight: number;
    totalAnswers: number;
    choiceCounts: Array<{ option: string; count: number }>;
  }>;
  responses: AdminInternalSurveyResponseEntry[];
}

export type TreasuryWarningBasis = 'available_balance' | 'master_balance';

export type TreasuryHealthStatus = 'healthy' | 'getting_low' | 'low' | 'empty';

export type PoolThresholdStatus = 'off' | 'healthy' | 'getting_low' | 'low' | 'empty';

export interface PoolThresholdRule {
  enabled: boolean;
  gettingLowThresholdP: number;
  lowThresholdP: number;
}

export interface PoolThresholdState extends PoolThresholdRule {
  pool: FinancePoolKey;
  balanceP: number;
  status: PoolThresholdStatus;
}

export type FinancePoolKey =
  | 'reserve'
  | 'users'
  | 'cashout'
  | 'arena_held'
  | 'third_party'
  | 'surveys'
  | 'booster'
  | 'perks'
  | 'arena'
  | 'referrals';

export type FinancePoolsBalance = Record<FinancePoolKey, number>;

export type FinanceEntryType =
  | 'third_party_revenue'
  | 'third_party_screenout'
  | 'third_party_reversal'
  | 'third_party_settlement'
  | 'internal_survey_payout'
  | 'internal_survey_screenout'
  | 'promo_survey_payout'
  | 'perk_payout'
  | 'level_reward_payout'
  | 'leaderboard_prize_payout'
  | 'drop_reward_payout'
  | 'friend_streak_payout'
  | 'friend_vault_payout'
  | 'community_survey_boost'
  | 'referral_payout'
  | 'arena_entry_hold'
  | 'arena_entry_refund'
  | 'arena_escrow_release'
  | 'arena_payout'
  | 'arena_rake'
  | 'payout_queued'
  | 'payout_refunded'
  | 'cashout_settled'
  | 'treasury_deposit'
  | 'treasury_ops_expense'
  | 'treasury_master_set'
  | 'pool_transfer'
  | 'user_liability_adjust';

export type FinanceCategory =
  | 'cpx_survey'
  | 'third_party_settlement'
  | 'internal_survey'
  | 'catalog_survey'
  | 'perk'
  | 'level_reward'
  | 'referral'
  | 'arena'
  | 'payout'
  | 'pool_transfer'
  | 'capital_deposit'
  | 'r_and_d'
  | 'wages'
  | 'infrastructure'
  | 'marketing'
  | 'reconciliation'
  | 'other';

export interface PlatformFinanceEntry {
  id: string;
  platformId: string;
  entryType: FinanceEntryType;
  category: FinanceCategory;
  masterDeltaP: number;
  userDeltaP: number;
  platformEarnedP: number;
  masterBalanceAfterP: number;
  poolDeltas: Partial<Record<FinancePoolKey, number>>;
  userId: string | null;
  username: string | null;
  referenceType: string | null;
  referenceId: string | null;
  note: string;
  staffId: string | null;
  staffName: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface PlatformFinanceSummary {
  platformId: string;
  currencySymbol: string;
  pPerGbp: number;
  pPerEur: number;
  pPerUsd: number;
  masterBalanceP: number;
  pools: FinancePoolsBalance;
  poolThresholds: Record<FinancePoolKey, PoolThresholdState>;
  pending3pReceivableP: number;
  totalUserBalanceLiabilityP: number;
  pendingPayoutsLiabilityP: number;
  arenaHeldLiabilityP: number;
  totalUserLiabilityP: number;
  availableBalanceP: number;
  monitoredBalanceP: number;
  warningBasis: TreasuryWarningBasis;
  gettingLowThresholdP: number;
  lowThresholdP: number;
  healthStatus: TreasuryHealthStatus;
  totals: {
    thirdPartyPlatformEarnedP: number;
    thirdPartyUserCreditedP: number;
    thirdPartySettledP: number;
    internalSurveySpentP: number;
    boosterSpentP: number;
    perkLevelReferralSpentP: number;
    arenaSpentP: number;
    cashoutSettledP: number;
    opsExpensesP: number;
    capitalDepositedP: number;
  };
  updatedBy: string | null;
  updatedAt: string;
  recentEntries: PlatformFinanceEntry[];
}

export type AnalyticsTimeframe = '7d' | '30d' | '90d' | 'all';

export interface SurveyChannelStats {
  attempts: number;
  completed: number;
  screenedOut: number;
  failedQuality: number;
  completionRatePct: number;
  screenOutRatePct: number;
  userEarnedP: number;
  platformEarnedP?: number;
  xpEarned: number;
}

export interface SurveyFunnelStats {
  totalAttempts: number;
  completed: number;
  screenedOut: number;
  failedQuality: number;
  completionRatePct: number;
  screenOutRatePct: number;
  bySource: {
    simulatedCatalog: SurveyChannelStats;
    internal: SurveyChannelStats;
    thirdPartyCpx: SurveyChannelStats;
  };
}

export interface ArenaFormatBreakdownRow {
  format: string;
  label: string;
  entries: number;
  settled: number;
  wins: number;
  winRatePct: number;
  totalEntryFeesP: number;
  totalPrizesP: number;
  totalXpWon: number;
  avgScore: number | null;
}

export interface ArenaControlModeStats {
  mode: string;
  runs: number;
  avgScore: number;
  bestScore: number;
  avgMultiplier: number;
  moveAccuracyPct: number;
}

export interface TileBlitzTelemetrySummary {
  runsAnalyzed: number;
  bestScore: number;
  avgScore: number;
  medianScore: number;
  p90Score: number;
  bestMultiplier: number;
  avgMultiplier: number;
  maxChain: number;
  moveAccuracyPct: number;
  totalClearedTiles: number;
  avgClearedTiles: number;
  avgReshuffles: number;
  avgElapsedSec: number;
  completedRuns: number;
  earlyExits: number;
  expiredRuns: number;
  byControlMode: ArenaControlModeStats[];
}

export interface ArenaDailyTrendPoint {
  date: string;
  entries: number;
  settled: number;
  spentP: number;
  wonP: number;
  xpWon: number;
  rakeP: number;
  subsidyP: number;
}

export interface ArenaAnalyticsSlot {
  status: 'ready_pending_launch' | 'active';
  matchesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  totalWageredP: number;
  totalPayoutP: number;
  netP: number;
  entriesRefunded?: number;
  settledMatches?: number;
  uniquePlayers?: number;
  winRatePct?: number;
  totalXpWon?: number;
  rakeCollectedP?: number;
  subsidyUsedP?: number;
  netMarginP?: number;
  avgFillRatePct?: number;
  refundRatePct?: number;
  heldReplaysCount?: number;
  flaggedReplayCount?: number;
  flaggedReplayRatePct?: number;
  scoreMismatchCount?: number;
  avgRank?: number | null;
  bestRank?: number | null;
  avgScore?: number | null;
  bestScore?: number | null;
  byFormat?: ArenaFormatBreakdownRow[];
  tileBlitz?: TileBlitzTelemetrySummary;
  dailySeries?: ArenaDailyTrendPoint[];
}

export interface ArenaHallOfFameEntry {
  rank: number;
  userId: string;
  username: string;
  publicProfileEnabled?: boolean;
  level: number;
  matchesPlayed: number;
  wins: number;
  winRatePct: number;
  totalPrizesWonP: number;
  totalXpWon: number;
  bestScore: number | null;
  bestMultiplier: number | null;
  isUser: boolean;
}

export interface ArenaHallOfFameResponse {
  currencySymbol: string;
  entries: ArenaHallOfFameEntry[];
  userRank: {
    global: string;
    matchesPlayed: number;
    wins: number;
    totalPrizesWonP: number;
    totalXpWon: number;
    bestScore: number | null;
  };
}

export interface UserAnalyticsDailyPoint {
  date: string;
  surveysCompleted: number;
  screenedOut: number;
  earnedP: number;
  xpEarned: number;
}

export interface UserAnalyticsSnapshot {
  platformId: string;
  currencySymbol: string;
  timeframe: AnalyticsTimeframe;
  sinceIso: string | null;
  summary: {
    lifetimeEarnedP: number;
    periodEarnedP: number;
    currentBalanceP: number;
    totalWithdrawnP: number;
    pendingPayoutP: number;
    totalXp: number;
    periodXp: number;
    level: number;
    avgEarnedPerSurveyP: number;
  };
  surveys: SurveyFunnelStats;
  earningsBySource: {
    simulatedSurveysP: number;
    internalSurveysP: number;
    thirdPartyCpxP: number;
    perksP: number;
    levelRewardsP: number;
    referralsP: number;
    adjustmentsP: number;
  };
  engagement: {
    activeCheckinDays: number;
    currentStreakDays: number;
    longestStreakDays: number;
    perksClaimed: number;
    referralsCount: number;
    profileCompletenessPct: number;
    memberSince: string;
  };
  dailySeries: UserAnalyticsDailyPoint[];
  arena: ArenaAnalyticsSlot;
}

export interface AdminAnalyticsDailyPoint {
  date: string;
  totalAttempts: number;
  completed: number;
  screenedOut: number;
  failedQuality: number;
  activeUsers: number;
  userEarnedP: number;
  platformEarnedP: number;
}

export interface PlatformSurveyBreakdownRow {
  id: string;
  title: string;
  source: 'internal' | 'simulated_catalog';
  scope?: string;
  attempts: number;
  completed: number;
  screenedOut: number;
  failedQuality: number;
  completionRatePct: number;
  userPaidP: number;
  avgQualityScore: number | null;
  isActive: boolean;
}

export interface CommunitySurveyAnalyticsSummary {
  hostedTotal: number;
  hostedFree: number;
  hostedBoosted: number;
  activeCount: number;
  flaggedCount: number;
  hiddenOrRemovedCount: number;
  completionsInRange: number;
  boostSpendPInRange: number;
}

export interface PlatformAnalyticsSnapshot {
  platformId: string;
  platformName: string;
  currencySymbol: string;
  pPerGbp: number;
  timeframe: AnalyticsTimeframe;
  sinceIso: string | null;
  summary: {
    totalUsers: number;
    activeUsersInRange: number;
    newUsersInRange: number;
    dau: number;
    wau: number;
    mau: number;
    avgProfileCompletenessPct: number;
    totalUserEarnedP: number;
    totalPlatformEarnedP: number;
    totalPayoutsPaidP: number;
    pendingPayoutsP: number;
  };
  surveys: SurveyFunnelStats;
  communitySurveys?: CommunitySurveyAnalyticsSummary;
  treasury: {
    masterBalanceP: number;
    availableBalanceP: number;
    totalUserLiabilityP: number;
    healthStatus: TreasuryHealthStatus;
  };
  topSurveys: PlatformSurveyBreakdownRow[];
  dailySeries: AdminAnalyticsDailyPoint[];
  arena: ArenaAnalyticsSlot;
}

export interface GlobalPlatformComparisonRow {
  platformId: string;
  platformName: string;
  currencySymbol: string;
  isActive: boolean;
  totalUsers: number;
  activeUsersInRange: number;
  totalAttempts: number;
  completed: number;
  screenedOut: number;
  failedQuality: number;
  completionRatePct: number;
  userEarnedP: number;
  platformEarnedP: number;
  masterBalanceP: number;
  availableBalanceP: number;
  healthStatus: TreasuryHealthStatus;
}

export interface GlobalAnalyticsSnapshot {
  timeframe: AnalyticsTimeframe;
  sinceIso: string | null;
  pPerGbp: number;
  summary: {
    totalPlatforms: number;
    activePlatforms: number;
    totalUsers: number;
    activeUsersInRange: number;
    newUsersInRange: number;
    dau: number;
    wau: number;
    mau: number;
    totalUserEarnedP: number;
    totalPlatformEarnedP: number;
    totalMasterBalanceP: number;
    totalAvailableBalanceP: number;
    totalUserLiabilityP: number;
    totalPayoutsPaidP: number;
    pendingPayoutsP: number;
  };
  surveys: SurveyFunnelStats;
  communitySurveys?: CommunitySurveyAnalyticsSummary;
  platforms: GlobalPlatformComparisonRow[];
  dailySeries: AdminAnalyticsDailyPoint[];
  arena: ArenaAnalyticsSlot;
}

export type ArenaEngineType = 'tile_blitz' | 'grid_recall' | 'circuit_rush' | 'combo_duel';

export type ArenaModeFormat =
  | 'duel_1v1_live'
  | 'duel_1v1_async'
  | 'lobby_fixed'
  | 'lobby_flexible'
  | 'async_leaderboard'
  | 'live_elimination'
  | 'solo_pve_ladder';

export type ArenaEarlyCapBehavior = 'settle_immediately' | 'wait_for_deadline';
export type ArenaUnderMinimumPolicy = 'auto_refund_cancel' | 'sponsor_and_settle';

export type ArenaTournamentStatus =
  | 'open'
  | 'countdown'
  | 'in_progress'
  | 'settling'
  | 'settled'
  | 'cancelled_refunded'
  | 'flagged_hold';

export type ArenaEntryStatus =
  | 'held'
  | 'playing'
  | 'submitted'
  | 'verified'
  | 'flagged_review'
  | 'settled'
  | 'refunded'
  | 'forfeited';

export type ArenaReplayReviewStatus = 'clean' | 'held_for_staff' | 'staff_approved' | 'staff_voided';

export type ArenaLegalDocType = 'master_terms' | 'game_rules' | 'eula' | 'privacy_policy';

export interface ArenaPayoutRank {
  rank: number;
  prizeP: number;
  prizeXp?: number;
  badgeKey?: string;
}

export interface ArenaMilestoneTable {
  minEntrants: number;
  label: string;
  payouts: ArenaPayoutRank[];
}

export interface ArenaBountyRule {
  id: string;
  title: string;
  triggerMinEntrants: number;
  bonusP: number;
  metric: string;
}

export interface ArenaUnderwriteSummary {
  entryFeeP: number;
  prizeShareP: number;
  feeShareP: number;
  platformFeeBps: number;
  minEntrants: number;
  maxEntrants: number;
  minCollectedPrizeP: number;
  maxCollectedPrizeP: number;
  baseGuaranteedTotalP: number;
  maxGuaranteedLiabilityP: number;
  baseGuaranteedTotalXp?: number;
  maxGuaranteedTotalXp?: number;
  worstCaseShortfallP: number;
  isLossMakingAtMin: boolean;
  allowArenaSubsidy: boolean;
  currentArenaPoolP: number;
  arenaCoversMaxGuaranteed: boolean;
  arenaCoversShortfall: boolean;
  valid: boolean;
  validationError: string | null;
}

export type ArenaExpiredPlayingPolicy = 'auto_submit_checkpoint' | 'forfeit';

export interface ArenaGovernanceSettings {
  globalKillSwitchPaused: boolean;
  minInputIntervalMs: number;
  autoHoldAnomalies: boolean;
  autoSettleExpiredRooms: boolean;
  sweepIntervalSec: number;
  extraGraceBufferSec: number;
  expiredPlayingEntryPolicy: ArenaExpiredPlayingPolicy;
  autoSettleAfterReplayReview: boolean;
}

export interface ArenaSweepRoomOutcome {
  tournamentId: string;
  title: string;
  outcome: 'settled' | 'refunded' | 'flagged_hold' | 'cancelled_empty' | 'skipped' | 'error';
  paidP?: number;
  refundedP?: number;
  entrantsCount?: number;
  reason?: string;
}

export interface ArenaSweepSummary {
  platformId: string;
  sweptAt: string;
  checkedCount: number;
  settledCount: number;
  refundedCount: number;
  cancelledEmptyCount: number;
  heldCount: number;
  errorCount: number;
  outcomes: ArenaSweepRoomOutcome[];
}

export interface ArenaGame {
  id: string;
  platformId: string;
  slug: string;
  engineType: ArenaEngineType;
  title: string;
  subtitle: string;
  description: string;
  skillCategory: string;
  displaySettingKey: string;
  defaultRules: Record<string, unknown>;
  engineReady: boolean;
  engineVersion: string;
  isActive: boolean;
  killSwitchPaused: boolean;
  sortOrder: number;
  updatedBy: string | null;
  updatedAt: string;
}

export interface ArenaMode {
  id: string;
  platformId: string;
  gameId: string;
  modeKey: string;
  title: string;
  format: ArenaModeFormat;
  minEntrants: number;
  maxEntrants: number;
  matchmakingTimeoutSec: number;
  postMinStartWindowSec: number;
  lobbyExpiryTtlSec: number;
  windowDurationSec: number;
  earlyCapBehavior: ArenaEarlyCapBehavior;
  underMinimumPolicy: ArenaUnderMinimumPolicy;
  settlementBufferSec: number;
  autoSpawnEnabled: boolean;
  targetOpenRooms: number;
  maxEntriesPerUserBracket: number;
  dailyUserEntryCap: number;
  ruleOverrides: Record<string, unknown>;
  tieBreakerSummary: string;
  disconnectPolicySummary: string;
  isActive: boolean;
  killSwitchPaused: boolean;
  updatedBy: string | null;
  updatedAt: string;
}

export interface ArenaEntryTier {
  id: string;
  platformId: string;
  modeId: string;
  tierLabel: string;
  entryFeeP: number;
  platformFeeBps: number;
  prizeShareP: number;
  feeShareP: number;
  basePayouts: ArenaPayoutRank[];
  milestoneTables: ArenaMilestoneTable[];
  bounties: ArenaBountyRule[];
  minCollectedPrizeP: number;
  maxGuaranteedLiabilityP: number;
  allowArenaSubsidy: boolean;
  isActive: boolean;
  killSwitchPaused: boolean;
  updatedBy: string | null;
  updatedAt: string;
  underwrite?: ArenaUnderwriteSummary;
}

export interface ArenaLegalDoc {
  id: string;
  platformId: string;
  docType: ArenaLegalDocType;
  gameId: string | null;
  version: number;
  title: string;
  bodyMarkdown: string;
  significantTermsOverrides: Record<string, unknown>;
  requireReconsent: boolean;
  isPublished: boolean;
  publishedBy: string | null;
  publishedAt: string;
  createdAt: string;
}

export interface ArenaSignificantTerms {
  gameTitle: string;
  modeTitle: string;
  modeFormat: ArenaModeFormat;
  tierLabel: string;
  currencySymbol: string;
  pPerGbp: number;
  entryFeeP: number;
  prizeShareP: number;
  feeShareP: number;
  platformFeePct: number;
  itemizedBreakdownText: string;
  basePayouts: ArenaPayoutRank[];
  milestoneTables: ArenaMilestoneTable[];
  bounties: ArenaBountyRule[];
  guaranteedPrizeTotalP: number;
  minEntrants: number;
  maxEntrants: number;
  registrationClosesAt: string | null;
  submissionDeadlineAt: string | null;
  refundPolicyText: string;
  tieBreakerText: string;
  disconnectPolicyText: string;
  engineType?: ArenaEngineType;
  engineVersion?: string;
  maxEntriesPerUserBracket?: number;
  targetScore?: number;
  gameRules?: Record<string, unknown>;
  requiredLegalDocs: Array<{
    docId: string;
    docType: ArenaLegalDocType;
    version: number;
    title: string;
    requireReconsent: boolean;
    acceptedByUser?: boolean;
  }>;
  needsConsent: boolean;
}

export interface ArenaTournament {
  id: string;
  platformId: string;
  gameId: string;
  modeId: string;
  tierId: string;
  title: string;
  status: ArenaTournamentStatus;
  snapshotConfig: Record<string, unknown>;
  entrantsCount: number;
  minEntrants: number;
  maxEntrants: number;
  opensAt: string;
  countdownStartsAt: string | null;
  registrationClosesAt: string | null;
  submissionDeadlineAt: string | null;
  settledAt: string | null;
  totalHeldP: number;
  totalPrizesPaidP: number;
  platformFeeSweptP: number;
  arenaSubsidyUsedP: number;
  createdAt: string;
  gameTitle?: string;
  engineType?: ArenaEngineType;
  engineReady?: boolean;
  engineVersion?: string;
  modeTitle?: string;
  modeFormat?: ArenaModeFormat;
  tierLabel?: string;
  entryFeeP?: number;
  prizeShareP?: number;
  feeShareP?: number;
  basePayouts?: ArenaPayoutRank[];
  milestoneTables?: ArenaMilestoneTable[];
  bounties?: ArenaBountyRule[];
}

export interface ArenaEntryRecord {
  id: string;
  tournamentId: string;
  platformId: string;
  userId: string;
  username?: string;
  attemptNumber: number;
  entryFeeP: number;
  prizeShareP: number;
  feeShareP: number;
  holdLedgerId: string | null;
  settlementLedgerId: string | null;
  status: ArenaEntryStatus;
  engineVersion?: string;
  serverScore: number | null;
  tieBreakerPrimary: number | null;
  tieBreakerSecondary: number | null;
  finalRank: number | null;
  prizeAwardedP: number;
  xpAwarded?: number;
  startedAt: string | null;
  submittedAt: string | null;
  createdAt: string;
  tournamentTitle?: string;
  tournamentStatus?: ArenaTournamentStatus;
  gameId?: string;
  gameTitle?: string;
  engineType?: ArenaEngineType;
  engineReady?: boolean;
  modeId?: string;
  modeTitle?: string;
  tierId?: string;
  tierLabel?: string;
}

export interface ArenaReplayRecord {
  id: string;
  entryId: string;
  tournamentId: string;
  platformId: string;
  userId: string;
  username?: string;
  riskScore?: number;
  engineType?: ArenaEngineType;
  engineVersion?: string;
  deterministicSeed?: string;
  rules?: TileBlitzRules;
  inputLog: Array<Record<string, unknown>>;
  replaySummary?: Record<string, unknown>;
  clientReportedScore: number;
  serverReplayedScore: number;
  scoreMismatch: boolean;
  minInputIntervalMs: number;
  antiCheatFlags: string[];
  reviewStatus: ArenaReplayReviewStatus;
  reviewedBy: string | null;
  reviewNote: string;
  reviewedAt: string | null;
  createdAt: string;
  tournamentTitle?: string;
  gameTitle?: string;
  entryFeeP?: number;
}

export interface AdminArenaStudioSnapshot {
  platformId: string;
  currencySymbol: string;
  pPerGbp: number;
  governance: ArenaGovernanceSettings;
  treasury: {
    arenaPoolP: number;
    arenaHeldPoolP: number;
    reservePoolP: number;
    openGuaranteedLiabilityP: number;
    pendingReplayCount: number;
    openRoomsCount: number;
  };
  games: ArenaGame[];
  modes: ArenaMode[];
  tiers: ArenaEntryTier[];
  tournaments: ArenaTournament[];
  legalDocs: ArenaLegalDoc[];
  replays: ArenaReplayRecord[];
}

export interface UserArenaOverview {
  platformId: string;
  currencySymbol: string;
  pPerGbp: number;
  globalKillSwitchPaused: boolean;
  stats: {
    matchesEntered: number;
    totalPrizesWonP: number;
    activeHeldEntriesP: number;
    winRatePct: number;
    totalXpWon?: number;
    totalEntryFeesP?: number;
    netP?: number;
    bestScore?: number | null;
    moveAccuracyPct?: number | null;
  };
  games: ArenaGame[];
  modes: ArenaMode[];
  tiers: ArenaEntryTier[];
  tournaments: ArenaTournament[];
  myEntries: ArenaEntryRecord[];
  legalDocs: Array<ArenaLegalDoc & { acceptedByUser: boolean }>;
  pendingConsentDocs: Array<{
    docId: string;
    docType: ArenaLegalDocType;
    version: number;
    title: string;
  }>;
}

export type TileBlitzControlMode = 'swipe' | 'tap';

export interface TileBlitzRules {
  gridSize: number;
  controlMode: TileBlitzControlMode;
  minTapGroup: number;
  durationSec: number;
  colorCount: number;
  baseTilePoints: number;
  speedWindowMs: number;
  multiplierStep: number;
  maxMultiplier: number;
  cascadeChainBonus: number;
  sizeBonusStep: number;
  minInputIntervalMs: number;
}

export interface TileBlitzMove {
  type: 'swap' | 'tap';
  r1: number;
  c1: number;
  r2?: number;
  c2?: number;
  elapsedMs: number;
}

export interface ArenaLeaderboardRow {
  rank: number;
  entryId: string;
  userId: string;
  username: string;
  publicProfileEnabled?: boolean;
  attemptNumber: number;
  status: ArenaEntryStatus;
  score: number | null;
  peakMultiplier: number | null;
  elapsedMs: number | null;
  prizeAwardedP: number;
  xpAwarded?: number;
  isCurrentUser: boolean;
  submittedAt: string | null;
}

export interface ArenaLeaderboardRoomMeta {
  id: string;
  status: ArenaTournamentStatus;
  modeFormat?: ArenaModeFormat;
  registrationClosesAt: string | null;
  submissionDeadlineAt: string | null;
  countdownStartsAt: string | null;
  settledAt: string | null;
}

export interface ArenaSessionStateResponse {
  entry: ArenaEntryRecord;
  tournament: ArenaTournament;
  game: {
    id: string;
    title: string;
    engineType: ArenaEngineType;
    engineVersion: string;
  };
  rules: TileBlitzRules;
  deterministicSeed: string;
  durationMs: number;
  remainingMs: number;
  serverNowIso: string;
  startedAtIso: string;
  savedMoves: TileBlitzMove[];
  autoFinalized?: boolean;
  leaderboard?: ArenaLeaderboardRow[];
}

export interface ArenaSessionSubmitResponse {
  entry: ArenaEntryRecord;
  replay: {
    id: string;
    clientReportedScore: number;
    serverReplayedScore: number;
    scoreMismatch: boolean;
    minInputIntervalMs: number;
    antiCheatFlags: string[];
    reviewStatus: ArenaReplayReviewStatus;
    peakMultiplier: number;
    lastScoreChangeElapsedMs: number;
    maxChain: number;
    totalMoves: number;
    validMoves: number;
    totalClearedTiles: number;
    reshufflesCount: number;
  };
  leaderboard: ArenaLeaderboardRow[];
  tournamentSettled: boolean;
}


