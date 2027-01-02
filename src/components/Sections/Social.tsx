import { useState, useEffect, useMemo, useRef } from 'react';
import { motion } from 'motion/react';
import { Award, Clock, Info, Lock, Trophy } from 'lucide-react';
import { dataService, UserProfile } from '../../services/dataService';
import type {
  ArenaHallOfFameResponse,
  LeaderboardPeriod,
  LeaderboardPodiumAward,
  LeaderboardPrizeBracket,
  TieredLeaderboardResponse,
} from '../../types';
import DisplayWrapper from '../DisplayWrapper';
import GroupDropsCard from '../GroupDropsCard';
import FriendNudgeBanner from '../FriendNudgeBanner';
import FriendsAndVaultsPanel from '../FriendsAndVaultsPanel';

interface PreviewLeaderboardPayload {
  period?: LeaderboardPeriod;
  defaultPeriod?: LeaderboardPeriod;
  enabledPeriods?: LeaderboardPeriod[];
  window?: TieredLeaderboardResponse['window'];
  minQualifiers?: TieredLeaderboardResponse['minQualifiers'];
  prizeBrackets?: LeaderboardPrizeBracket[];
  fundingPool?: 'perks' | 'reserve';
  previousWinners?: LeaderboardPodiumAward[];
  entries: TieredLeaderboardResponse['entries'];
  userRank: TieredLeaderboardResponse['userRank'];
}

interface SocialProps {
  user: UserProfile | null;
  previewLeaderboard?: PreviewLeaderboardPayload;
  previewArenaLeaderboard?: ArenaHallOfFameResponse;
  initialTab?: 'earned' | 'battles' | 'friends';
  onOpenProfile?: (username: string) => void;
  publicProfilesEnabled?: boolean;
}

const PERIOD_LABELS: Record<LeaderboardPeriod, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  all_time: 'All-Time',
};

const ALL_PERIODS: LeaderboardPeriod[] = ['daily', 'weekly', 'monthly', 'all_time'];

function formatCountdown(targetIso: string | null, nowMs: number): string {
  if (!targetIso) return '';
  const diffMs = new Date(targetIso).getTime() - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Resetting soon';
  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

function formatBadgeLabel(badgeKey: string): string {
  return badgeKey
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatRankLabel(rank: number): string {
  if (rank === 1) return '🥇 1';
  if (rank === 2) return '🥈 2';
  if (rank === 3) return '🥉 3';
  return `#${rank}`;
}

function formatBracketRange(rankFrom: number, rankTo: number): string {
  if (rankFrom === rankTo) return formatRankLabel(rankFrom);
  return `#${rankFrom}–#${rankTo}`;
}

function formatPrizeSummary(
  prizeP: number,
  prizeXp: number,
  badgeKey?: string | null,
  dropCount?: number | null
): string[] {
  const parts: string[] = [];
  if (prizeP > 0) parts.push(`P${prizeP.toLocaleString()}`);
  if (prizeXp > 0) parts.push(`+${prizeXp.toLocaleString()} XP`);
  if ((dropCount ?? 0) > 0) {
    parts.push(`${dropCount}x Chest${(dropCount ?? 0) > 1 ? 's' : ''}`);
  }
  if (badgeKey) parts.push(formatBadgeLabel(badgeKey));
  return parts;
}

function formatShortDate(iso: string, timezone?: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
  } catch {
    return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
}

export default function Social({
  user,
  previewLeaderboard,
  previewArenaLeaderboard,
  initialTab = 'earned',
  onOpenProfile,
  publicProfilesEnabled,
}: SocialProps) {
  const profileGate = user?.displaySettings?.['feature.public_profiles'];
  const canOpenProfiles = Boolean(
    onOpenProfile && (publicProfilesEnabled ?? (!profileGate || profileGate.type === 'display'))
  );
  const leaderboardSetting = user?.displaySettings?.['feature.leaderboard'];
  const isEarnedHidden = leaderboardSetting?.type === 'hidden';
  const isEarnedDisabled = leaderboardSetting?.type === 'disabled';

  const friendsSetting = user?.displaySettings?.['feature.friends'];
  const isFriendsHidden = friendsSetting?.type === 'hidden';
  const isFriendsDisabled = friendsSetting?.type === 'disabled';

  const nudgesSetting = user?.displaySettings?.['feature.nudges'];
  const isNudgesHidden = nudgesSetting?.type === 'hidden';
  const isNudgesDisabled = nudgesSetting?.type === 'disabled';

  const getInitialTab = (): 'earned' | 'battles' | 'friends' => {
    if (initialTab === 'earned' && (isEarnedHidden || isEarnedDisabled)) {
      return !isFriendsHidden && !isFriendsDisabled ? 'friends' : 'battles';
    }
    if (initialTab === 'friends' && (isFriendsHidden || isFriendsDisabled)) {
      return !isEarnedHidden && !isEarnedDisabled ? 'earned' : 'battles';
    }
    return initialTab;
  };

  const [tab, setTab] = useState<'earned' | 'battles' | 'friends'>(getInitialTab);

  const [selectedPeriod, setSelectedPeriod] = useState<LeaderboardPeriod>(
    previewLeaderboard?.period ?? previewLeaderboard?.defaultPeriod ?? 'weekly'
  );
  const hasUserSelectedPeriod = useRef(false);

  const [lbData, setLbData] = useState<TieredLeaderboardResponse | null>(
    previewLeaderboard
      ? {
          period: previewLeaderboard.period ?? 'weekly',
          defaultPeriod: previewLeaderboard.defaultPeriod ?? 'weekly',
          enabledPeriods: previewLeaderboard.enabledPeriods ?? ALL_PERIODS,
          window: previewLeaderboard.window ?? {
            startIso: null,
            endIso: null,
            nextResetIso: null,
            timezone: 'Europe/London',
          },
          minQualifiers: previewLeaderboard.minQualifiers ?? { minNetSurveys: 0, minNetEarningsP: 0 },
          prizeBrackets: previewLeaderboard.prizeBrackets ?? [],
          fundingPool: previewLeaderboard.fundingPool ?? 'perks',
          userRank: previewLeaderboard.userRank,
          entries: previewLeaderboard.entries,
          previousWinners: previewLeaderboard.previousWinners ?? [],
        }
      : null
  );
  const [loading, setLoading] = useState(!previewLeaderboard);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [arenaHall, setArenaHall] = useState<ArenaHallOfFameResponse | null>(previewArenaLeaderboard ?? null);
  const [arenaLoading, setArenaLoading] = useState(false);

  useEffect(() => {
    if (tab === 'earned' && (isEarnedHidden || isEarnedDisabled)) {
      setTab(isFriendsHidden || isFriendsDisabled ? 'battles' : 'friends');
    } else if (tab === 'friends' && (isFriendsHidden || isFriendsDisabled)) {
      setTab(!isEarnedHidden && !isEarnedDisabled ? 'earned' : 'battles');
    }
  }, [tab, isEarnedHidden, isEarnedDisabled, isFriendsHidden, isFriendsDisabled]);

  useEffect(() => {
    if (previewLeaderboard) {
      setLbData({
        period: previewLeaderboard.period ?? selectedPeriod,
        defaultPeriod: previewLeaderboard.defaultPeriod ?? 'weekly',
        enabledPeriods: previewLeaderboard.enabledPeriods ?? ALL_PERIODS,
        window: previewLeaderboard.window ?? {
          startIso: null,
          endIso: null,
          nextResetIso: null,
          timezone: 'Europe/London',
        },
        minQualifiers: previewLeaderboard.minQualifiers ?? { minNetSurveys: 0, minNetEarningsP: 0 },
        prizeBrackets: previewLeaderboard.prizeBrackets ?? [],
        fundingPool: previewLeaderboard.fundingPool ?? 'perks',
        userRank: previewLeaderboard.userRank,
        entries: previewLeaderboard.entries,
        previousWinners: previewLeaderboard.previousWinners ?? [],
      });
      setLoading(false);
      return;
    }
    if (!user || isEarnedHidden || isEarnedDisabled) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const reqPeriod = hasUserSelectedPeriod.current ? selectedPeriod : undefined;

    dataService
      .getLeaderboard(reqPeriod)
      .then((res) => {
        if (cancelled) return;
        setLbData(res);
        if (!hasUserSelectedPeriod.current && res.period !== selectedPeriod) {
          setSelectedPeriod(res.period);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, user?.balance, user?.xp, selectedPeriod, previewLeaderboard, isEarnedHidden, isEarnedDisabled]);

  useEffect(() => {
    if (tab !== 'earned' || !lbData?.window.nextResetIso) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [tab, lbData?.window.nextResetIso]);

  useEffect(() => {
    if (tab !== 'battles') return;
    if (previewArenaLeaderboard) {
      setArenaHall(previewArenaLeaderboard);
      setArenaLoading(false);
      return;
    }
    if (!user) {
      setArenaLoading(false);
      return;
    }
    setArenaLoading(true);
    dataService
      .getArenaHallOfFame()
      .then((res) => {
        setArenaHall(res);
      })
      .catch(() => {})
      .finally(() => setArenaLoading(false));
  }, [tab, user?.id, user?.balance, user?.xp, previewArenaLeaderboard]);

  const activePeriod = lbData?.period ?? selectedPeriod;
  const enabledPeriods = useMemo(
    () => (lbData?.enabledPeriods?.length ? lbData.enabledPeriods : ALL_PERIODS),
    [lbData?.enabledPeriods]
  );
  const rankStats = lbData?.userRank ?? {
    global: '—',
    weekly: 'P0',
    lifetimeEarnings: 'P0',
    surveysCompleted: 0,
    ratio: '—',
  };
  const entries = lbData?.entries ?? [];
  const prizeBrackets = lbData?.prizeBrackets ?? [];
  const previousWinners = lbData?.previousWinners ?? [];
  const minQualifiers = lbData?.minQualifiers ?? { minNetSurveys: 0, minNetEarningsP: 0 };
  const isAllTime = activePeriod === 'all_time';
  const countdownText = !isAllTime ? formatCountdown(lbData?.window.nextResetIso ?? null, nowMs) : '';

  const periodHeading = isAllTime
    ? 'All-Time Hall of Fame'
    : `${PERIOD_LABELS[activePeriod]} Clean Earnings Leaderboard`;

  const earnedCardLabel = isAllTime ? 'All-Time Earned' : `${PERIOD_LABELS[activePeriod]} Net Earned`;
  const surveysCardLabel = isAllTime ? 'Clean Surveys' : `${PERIOD_LABELS[activePeriod]} Net Surveys`;

  const topWinnerPrizes = useMemo(() => prizeBrackets.slice(0, 4), [prizeBrackets]);

  return (
    <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-5 mb-5">
      {user && !previewLeaderboard && !isNudgesHidden && !isNudgesDisabled && !isFriendsHidden && !isFriendsDisabled && (
        <FriendNudgeBanner enabled={Boolean(user)} onOpenFriends={() => setTab('friends')} />
      )}
      <div className="flex gap-4 mb-4 sm:mb-6 border-b border-white/10">
        {!isEarnedHidden && (
          <button
            type="button"
            disabled={isEarnedDisabled}
            aria-disabled={isEarnedDisabled}
            title={isEarnedDisabled ? leaderboardSetting?.unlockRequirement || 'Locked' : undefined}
            onClick={() => {
              if (isEarnedDisabled) return;
              setTab('earned');
            }}
            className={`min-h-[44px] px-2 pb-2 text-[0.7rem] font-extrabold uppercase transition-all whitespace-nowrap flex items-center gap-1.5 ${
              isEarnedDisabled
                ? 'text-gray-500 opacity-60 cursor-not-allowed'
                : tab === 'earned'
                  ? 'text-[#00d4ff] border-b-2 border-[#00d4ff]'
                  : 'text-gray-500 hover:text-gray-300'
            }`}
          >
            Earned
            {isEarnedDisabled && <Lock size={11} className="text-amber-300 shrink-0" />}
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('battles')}
          className={`min-h-[44px] px-2 pb-2 text-[0.7rem] font-extrabold uppercase transition-all whitespace-nowrap ${
            tab === 'battles' ? 'text-[#00d4ff] border-b-2 border-[#00d4ff]' : 'text-gray-500 hover:text-gray-300'
          }`}
        >
          Battles
        </button>
        {user && !isFriendsHidden && (
          <button
            type="button"
            disabled={isFriendsDisabled}
            aria-disabled={isFriendsDisabled}
            title={isFriendsDisabled ? friendsSetting?.unlockRequirement || 'Locked' : undefined}
            onClick={() => {
              if (isFriendsDisabled) return;
              setTab('friends');
            }}
            className={`min-h-[44px] px-2 pb-2 text-[0.7rem] font-extrabold uppercase transition-all whitespace-nowrap flex items-center gap-1.5 ${
              isFriendsDisabled
                ? 'text-gray-500 opacity-60 cursor-not-allowed'
                : tab === 'friends'
                  ? 'text-[#00d4ff] border-b-2 border-[#00d4ff]'
                  : 'text-gray-500 hover:text-gray-300'
            }`}
          >
            Friends
            {isFriendsDisabled && <Lock size={11} className="text-amber-300 shrink-0" />}
          </button>
        )}
      </div>

      {tab === 'friends' && user && !isFriendsHidden && !isFriendsDisabled && (
        <FriendsAndVaultsPanel
          currencySymbol="P"
          canOpenProfiles={canOpenProfiles}
          onOpenProfile={onOpenProfile}
          displaySettings={user.displaySettings}
        />
      )}

      {tab === 'earned' && !isEarnedHidden && !isEarnedDisabled && (
        <DisplayWrapper settings={leaderboardSetting}>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4 sm:space-y-5">
            {/* Period Selector Pills & Countdown */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Leaderboard timeframe"
              >
                {enabledPeriods.map((periodKey) => {
                  const isActive = activePeriod === periodKey;
                  return (
                    <button
                      key={periodKey}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        hasUserSelectedPeriod.current = true;
                        setSelectedPeriod(periodKey);
                      }}
                      className={`min-h-[44px] px-3.5 rounded-xl text-[0.7rem] font-extrabold uppercase tracking-wide transition-all whitespace-nowrap ${
                        isActive
                          ? 'bg-[#00d4ff]/20 text-[#00d4ff] border border-[#00d4ff]/50 shadow-[0_0_12px_rgba(0,212,255,0.18)]'
                          : 'bg-white/5 text-gray-400 border border-white/10 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {PERIOD_LABELS[periodKey]}
                    </button>
                  );
                })}
              </div>

              {isAllTime ? (
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-[0.65rem] text-gray-300">
                  <Trophy size={13} className="text-amber-300 shrink-0" aria-hidden="true" />
                  <span>Cumulative Hall of Fame · No resets or prizes</span>
                </div>
              ) : (
                countdownText && (
                  <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#eb008b]/10 border border-[#eb008b]/30 text-[0.65rem] text-pink-200 tabular-nums">
                    <Clock size={13} className="text-[#eb008b] shrink-0" aria-hidden="true" />
                    <span>Resets in {countdownText}</span>
                    {lbData?.window.timezone && (
                      <span className="text-gray-400 hidden sm:inline">({lbData.window.timezone})</span>
                    )}
                  </div>
                )
              )}
            </div>

            {/* Stat Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
              <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">
                  {isAllTime ? 'All-Time Rank' : `${PERIOD_LABELS[activePeriod]} Rank`}
                </span>
                <span className="text-[0.9rem] font-semibold tabular-nums text-white">{rankStats.global}</span>
              </div>
              <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">{earnedCardLabel}</span>
                <span
                  className={`text-[0.9rem] font-semibold tabular-nums ${
                    (rankStats.netEarningsP ?? 0) < 0 ? 'text-rose-400' : 'text-[#00ff88]'
                  }`}
                >
                  {rankStats.lifetimeEarnings ?? rankStats.weekly}
                </span>
              </div>
              <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">{surveysCardLabel}</span>
                <span
                  className={`text-[0.9rem] font-semibold tabular-nums ${
                    (rankStats.netSurveysCompleted ?? 0) < 0 ? 'text-rose-400' : 'text-[#00d4ff]'
                  }`}
                >
                  {rankStats.surveysCompleted !== undefined ? rankStats.surveysCompleted.toLocaleString() : rankStats.ratio}
                </span>
              </div>
            </div>

            {/* Private Reversal Explanation Banner (signed-in user only) */}
            {user && rankStats.negativeScoreExplanation && (
              <div
                role="status"
                className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 text-xs text-rose-100"
              >
                <Info size={15} className="text-rose-300 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-rose-200 mb-0.5">Period Score Adjustment (Visible Only to You)</p>
                  <p className="text-rose-100/90 leading-relaxed">{rankStats.negativeScoreExplanation}</p>
                </div>
              </div>
            )}

            {/* Private Neutral Eligibility Notice (no internal flags leaked) */}
            {user && rankStats.eligible === false && (
              <div
                role="status"
                className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-400/30 text-xs text-amber-100"
              >
                <Info size={15} className="text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="leading-relaxed">
                  Leaderboard rankings and podium prizes are currently paused for your account. Your surveys and account
                  activity continue to be tracked normally.
                </p>
              </div>
            )}

            {user && !previewLeaderboard && (
              <GroupDropsCard displaySettings={user.displaySettings} compact />
            )}

            {/* Podium Prize Brackets & Min Qualifier Preview */}
            {!isAllTime && topWinnerPrizes.length > 0 && (
              <div className="glass-card rounded-2xl p-3 sm:p-4 border border-[#00d4ff]/20 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Award size={14} className="text-[#00d4ff] shrink-0" aria-hidden="true" />
                    <span className="text-[0.7rem] font-extrabold uppercase text-[#00d4ff]">
                      {PERIOD_LABELS[activePeriod]} Podium Prizes
                    </span>
                  </div>
                  {(minQualifiers.minNetSurveys > 0 || minQualifiers.minNetEarningsP > 0) && (
                    <span className="text-[0.65rem] text-gray-400 tabular-nums">
                      Min qualifier:{' '}
                      {minQualifiers.minNetSurveys > 0 && `${minQualifiers.minNetSurveys} clean survey${minQualifiers.minNetSurveys === 1 ? '' : 's'}`}
                      {minQualifiers.minNetSurveys > 0 && minQualifiers.minNetEarningsP > 0 && ' · '}
                      {minQualifiers.minNetEarningsP > 0 && `P${minQualifiers.minNetEarningsP.toLocaleString()}`}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {topWinnerPrizes.map((bracket) => {
                    const summary = formatPrizeSummary(
                      bracket.prizeP,
                      bracket.prizeXp,
                      bracket.badgeKey,
                      bracket.dropCount
                    );
                    return (
                      <div
                        key={`${bracket.rankFrom}-${bracket.rankTo}`}
                        className="rounded-xl bg-white/5 border border-white/10 px-3 py-2 flex items-center justify-between sm:flex-col sm:items-start gap-1"
                      >
                        <span className="text-[0.72rem] font-bold text-white tabular-nums">
                          {formatBracketRange(bracket.rankFrom, bracket.rankTo)}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 text-[0.65rem]">
                          {summary.length > 0 ? (
                            summary.map((part) => (
                              <span
                                key={part}
                                className={`px-1.5 py-0.5 rounded-md font-semibold tabular-nums ${
                                  part.startsWith('P')
                                    ? 'bg-[#00ff88]/15 text-[#00ff88]'
                                    : part.startsWith('+')
                                      ? 'bg-[#eb008b]/15 text-[#ff70c0]'
                                      : part.includes('Chest')
                                        ? 'bg-[#b500ff]/20 text-[#e09bff]'
                                        : 'bg-amber-400/15 text-amber-200'
                                }`}
                              >
                                {part}
                              </span>
                            ))
                          ) : (
                            <span className="text-gray-500">—</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Previous Settled Winners Strip */}
            {!isAllTime && previousWinners.length > 0 && (
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[0.65rem] font-extrabold uppercase text-amber-300 flex items-center gap-1.5">
                    <Trophy size={12} aria-hidden="true" />
                    Last {PERIOD_LABELS[activePeriod]} Winners
                  </span>
                  {previousWinners[0]?.windowEndIso && (
                    <span className="text-[0.6rem] text-gray-500 tabular-nums">
                      Ended {formatShortDate(previousWinners[0].windowEndIso, lbData?.window.timezone)}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {previousWinners.slice(0, 5).map((winner) => (
                    <div
                      key={`${winner.rank}-${winner.userId}`}
                      className="flex items-center gap-2 rounded-xl bg-white/5 border border-white/10 px-2.5 py-1.5 text-[0.68rem]"
                    >
                      <span className="font-bold tabular-nums">{formatRankLabel(winner.rank)}</span>
                      {winner.publicProfileEnabled !== false && canOpenProfiles && onOpenProfile ? (
                        <button
                          type="button"
                          onClick={() => onOpenProfile(winner.username)}
                          className="font-semibold text-white hover:text-[#00d4ff] hover:underline transition-colors cursor-pointer text-left"
                        >
                          {winner.username}
                        </button>
                      ) : (
                        <span className="font-semibold text-white">{winner.username}</span>
                      )}
                      {(winner.awardedP > 0 || winner.awardedXp > 0) && (
                        <span className="text-[#00ff88] tabular-nums font-semibold">
                          {[
                            winner.awardedP > 0 ? `P${winner.awardedP.toLocaleString()}` : '',
                            winner.awardedXp > 0 ? `+${winner.awardedXp.toLocaleString()} XP` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                      {(winner.awardedDropCount ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-[#b500ff]/20 text-[#e09bff] text-[0.6rem] font-semibold tabular-nums">
                          +{winner.awardedDropCount}x Chest{(winner.awardedDropCount ?? 0) > 1 ? 's' : ''}
                        </span>
                      )}
                      {winner.badgeKey && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-200 text-[0.6rem] font-semibold">
                          {formatBadgeLabel(winner.badgeKey)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Rankings Table */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase">{periodHeading}</h3>
                <span className="text-[0.65rem] text-gray-400">
                  {isAllTime
                    ? 'Net clean P earned all-time'
                    : 'Net clean P earned in current window (community surveys & admin credits excluded)'}
                </span>
              </div>

              {!user && !previewLeaderboard ? (
                <p className="text-sm text-gray-400">Sign in to view live SocialSurveys rankings.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[0.8rem]">
                    <thead>
                      <tr className="text-gray-500 text-[0.6rem] uppercase border-b border-white/10">
                        <th className="pb-3 px-2">Rank</th>
                        <th className="pb-3 px-2">User</th>
                        {!isAllTime && prizeBrackets.length > 0 && (
                          <th className="pb-3 px-2 hidden sm:table-cell">Prize Preview</th>
                        )}
                        <th className="pb-3 px-2 text-right">Net Surveys</th>
                        <th className="pb-3 px-2 text-right">{isAllTime ? 'All-Time Net' : 'Net Earned'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {loading ? (
                        [1, 2, 3].map((i) => (
                          <tr key={i} className="animate-pulse">
                            <td className="py-3 px-2 h-10 bg-white/5 rounded-l-lg" />
                            <td className="py-3 px-2 h-10 bg-white/5" />
                            {!isAllTime && prizeBrackets.length > 0 && (
                              <td className="py-3 px-2 h-10 bg-white/5 hidden sm:table-cell" />
                            )}
                            <td className="py-3 px-2 h-10 bg-white/5" />
                            <td className="py-3 px-2 h-10 bg-white/5 rounded-r-lg" />
                          </tr>
                        ))
                      ) : entries.length === 0 ? (
                        <tr>
                          <td
                            colSpan={!isAllTime && prizeBrackets.length > 0 ? 5 : 4}
                            className="py-8 text-center text-gray-400 text-xs"
                          >
                            {isAllTime
                              ? 'No clean survey earnings recorded yet.'
                              : `No qualifying ${PERIOD_LABELS[activePeriod].toLowerCase()} entries yet. Complete a survey to claim #1!`}
                          </td>
                        </tr>
                      ) : (
                        entries.map((entry) => {
                          const prizeTags = entry.prizePreview
                            ? formatPrizeSummary(
                                entry.prizePreview.prizeP,
                                entry.prizePreview.prizeXp,
                                entry.prizePreview.badgeKey,
                                entry.prizePreview.dropCount
                              )
                            : [];
                          return (
                            <tr
                              key={`${activePeriod}-${entry.rank}-${entry.username}`}
                              className={`transition-colors ${
                                entry.isUser ? 'bg-[#eb008b]/12' : 'hover:bg-white/5'
                              }`}
                            >
                              <td className="py-3 px-2 font-semibold tabular-nums whitespace-nowrap">
                                {formatRankLabel(entry.rank)}
                              </td>
                              <td className="py-3 px-2 font-semibold">
                                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                  {entry.publicProfileEnabled !== false && canOpenProfiles && onOpenProfile ? (
                                    <button
                                      type="button"
                                      onClick={() => onOpenProfile(entry.username)}
                                      className="text-white hover:text-[#00d4ff] hover:underline transition-colors cursor-pointer text-left"
                                    >
                                      {entry.username}
                                    </button>
                                  ) : (
                                    <span>{entry.username}</span>
                                  )}
                                  {entry.level !== undefined && (
                                    <span className="text-[0.65rem] tabular-nums text-gray-400">
                                      L{entry.level}
                                    </span>
                                  )}
                                  {entry.isUser && <span className="text-[#eb008b] text-[0.6rem]">(You)</span>}
                                </div>
                                {!isAllTime && prizeTags.length > 0 && (
                                  <div className="flex flex-wrap gap-1 mt-1 sm:hidden">
                                    {prizeTags.map((tag) => (
                                      <span
                                        key={tag}
                                        className="px-1.5 py-0.5 rounded bg-white/10 text-[0.58rem] text-[#00ff88] font-semibold tabular-nums"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              {!isAllTime && prizeBrackets.length > 0 && (
                                <td className="py-3 px-2 hidden sm:table-cell">
                                  {prizeTags.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {prizeTags.map((tag) => (
                                        <span
                                          key={tag}
                                          className={`px-1.5 py-0.5 rounded-md text-[0.6rem] font-semibold tabular-nums whitespace-nowrap ${
                                            tag.startsWith('P')
                                              ? 'bg-[#00ff88]/15 text-[#00ff88]'
                                              : tag.startsWith('+')
                                                ? 'bg-[#eb008b]/15 text-[#ff70c0]'
                                                : tag.includes('Chest')
                                                  ? 'bg-[#b500ff]/20 text-[#e09bff]'
                                                  : 'bg-amber-400/15 text-amber-200'
                                          }`}
                                        >
                                          {tag}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-gray-600 text-xs">—</span>
                                  )}
                                </td>
                              )}
                              <td className="py-3 px-2 text-right tabular-nums text-gray-300">
                                {entry.surveysCompleted !== undefined ? entry.surveysCompleted.toLocaleString() : '—'}
                              </td>
                              <td className="py-3 px-2 text-right font-bold tabular-nums text-[#eb008b] whitespace-nowrap">
                                {entry.earnings}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </motion.div>
        </DisplayWrapper>
      )}

      {tab === 'battles' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4 sm:space-y-6">
          {!user && !previewArenaLeaderboard ? (
            <div className="text-center py-8">
              <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase mb-2">Arena Hall of Fame</h3>
              <p className="text-sm text-gray-400">Sign in to view live Challenge Arena rankings.</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                  <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Arena Rank</span>
                  <span className="text-[0.9rem] font-semibold tabular-nums text-white">
                    {arenaHall?.userRank.global ?? '—'}
                  </span>
                </div>
                <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                  <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Prizes Won</span>
                  <span className="text-[0.9rem] font-semibold tabular-nums text-[#00ff88]">
                    {arenaHall?.currencySymbol ?? 'P'}
                    {(arenaHall?.userRank.totalPrizesWonP ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                  <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">XP Won</span>
                  <span className="text-[0.9rem] font-semibold tabular-nums text-[#eb008b]">
                    +{(arenaHall?.userRank.totalXpWon ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                  <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Best Score</span>
                  <span className="text-[0.9rem] font-semibold tabular-nums text-[#00d4ff]">
                    {arenaHall?.userRank.bestScore !== null && arenaHall?.userRank.bestScore !== undefined
                      ? arenaHall.userRank.bestScore.toLocaleString()
                      : '—'}
                  </span>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase">Arena Hall of Fame</h3>
                  <span className="text-[0.65rem] text-gray-400">Ranked by prizes, XP &amp; wins</span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[0.8rem]">
                    <thead>
                      <tr className="text-gray-500 text-[0.6rem] uppercase border-b border-white/10">
                        <th className="pb-3 px-2">Rank</th>
                        <th className="pb-3 px-2">Player</th>
                        <th className="pb-3 px-2 text-right">W / Matches</th>
                        <th className="pb-3 px-2 text-right">Win %</th>
                        <th className="pb-3 px-2 text-right">Best Score</th>
                        <th className="pb-3 px-2 text-right">Prizes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {arenaLoading && !arenaHall ? (
                        [1, 2, 3].map((i) => (
                          <tr key={i} className="animate-pulse">
                            <td className="py-3 px-2 h-10 bg-white/5 rounded-l-lg" />
                            <td className="py-3 px-2 h-10 bg-white/5" />
                            <td className="py-3 px-2 h-10 bg-white/5" />
                            <td className="py-3 px-2 h-10 bg-white/5" />
                            <td className="py-3 px-2 h-10 bg-white/5" />
                            <td className="py-3 px-2 h-10 bg-white/5 rounded-r-lg" />
                          </tr>
                        ))
                      ) : !arenaHall || arenaHall.entries.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-gray-400 text-xs">
                            No settled Arena matches yet. Enter a competition to claim the first spot!
                          </td>
                        </tr>
                      ) : (
                        arenaHall.entries.map((entry) => {
                          const sym = arenaHall.currencySymbol || 'P';
                          const hasP = entry.totalPrizesWonP > 0;
                          const hasXp = entry.totalXpWon > 0;
                          return (
                            <tr
                              key={`${entry.rank}-${entry.userId}`}
                              className={`transition-colors ${
                                entry.isUser ? 'bg-[#eb008b]/12' : 'hover:bg-white/5'
                              }`}
                            >
                              <td className="py-3 px-2 font-semibold tabular-nums whitespace-nowrap">
                                {formatRankLabel(entry.rank)}
                              </td>
                              <td className="py-3 px-2 font-semibold whitespace-nowrap">
                                {entry.publicProfileEnabled !== false && canOpenProfiles && onOpenProfile ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenProfile(entry.username)}
                                    className="text-white hover:text-[#00d4ff] hover:underline transition-colors cursor-pointer text-left"
                                  >
                                    {entry.username}
                                  </button>
                                ) : (
                                  <span>{entry.username}</span>
                                )}
                                <span className="text-[0.65rem] tabular-nums text-gray-400 ml-2">
                                  L{entry.level}
                                </span>
                                {entry.isUser && <span className="text-[#eb008b] text-[0.6rem] ml-1.5">(You)</span>}
                              </td>
                              <td className="py-3 px-2 text-right tabular-nums text-gray-300">
                                {entry.wins} / {entry.matchesPlayed}
                              </td>
                              <td className="py-3 px-2 text-right tabular-nums text-[#00d4ff]">
                                {entry.winRatePct}%
                              </td>
                              <td className="py-3 px-2 text-right tabular-nums text-white">
                                {entry.bestScore !== null ? entry.bestScore.toLocaleString() : '—'}
                              </td>
                              <td className="py-3 px-2 text-right tabular-nums whitespace-nowrap">
                                {hasP && (
                                  <span className="font-bold text-[#00ff88]">
                                    {sym}
                                    {entry.totalPrizesWonP.toLocaleString()}
                                  </span>
                                )}
                                {hasP && hasXp && <span className="text-gray-500 mx-1">·</span>}
                                {hasXp && (
                                  <span className="font-bold text-[#eb008b]">
                                    +{entry.totalXpWon.toLocaleString()} XP
                                  </span>
                                )}
                                {!hasP && !hasXp && <span className="text-gray-500">—</span>}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </motion.div>
      )}
    </div>
  );
}
