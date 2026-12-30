import { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Lock } from 'lucide-react';
import { dataService, LeaderboardEntry, UserProfile } from '../../services/dataService';
import type { ArenaHallOfFameResponse } from '../../types';
import DisplayWrapper from '../DisplayWrapper';

interface SocialProps {
  user: UserProfile | null;
  previewLeaderboard?: {
    entries: LeaderboardEntry[];
    userRank: {
      global: string;
      weekly: string;
      lifetimeEarnings?: string;
      surveysCompleted?: number;
      ratio: string;
    };
  };
  previewArenaLeaderboard?: ArenaHallOfFameResponse;
  initialTab?: 'earned' | 'battles';
}

export default function Social({
  user,
  previewLeaderboard,
  previewArenaLeaderboard,
  initialTab = 'earned',
}: SocialProps) {
  const leaderboardSetting = user?.displaySettings?.['feature.leaderboard'];
  const isEarnedHidden = leaderboardSetting?.type === 'hidden';
  const isEarnedDisabled = leaderboardSetting?.type === 'disabled';

  const [tab, setTab] = useState<'earned' | 'battles'>(
    initialTab === 'earned' && (isEarnedHidden || isEarnedDisabled) ? 'battles' : initialTab
  );
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>(previewLeaderboard?.entries ?? []);
  const [rankStats, setRankStats] = useState<{
    global: string;
    weekly: string;
    lifetimeEarnings?: string;
    surveysCompleted?: number;
    ratio: string;
  }>(previewLeaderboard?.userRank ?? { global: '-', weekly: 'P0', lifetimeEarnings: 'P0', surveysCompleted: 0, ratio: '—' });
  const [loading, setLoading] = useState(!previewLeaderboard);

  const [arenaHall, setArenaHall] = useState<ArenaHallOfFameResponse | null>(previewArenaLeaderboard ?? null);
  const [arenaLoading, setArenaLoading] = useState(false);

  useEffect(() => {
    if (tab === 'earned' && (isEarnedHidden || isEarnedDisabled)) {
      setTab('battles');
    }
  }, [tab, isEarnedHidden, isEarnedDisabled]);

  useEffect(() => {
    if (previewLeaderboard) {
      setLeaderboard(previewLeaderboard.entries);
      setRankStats(previewLeaderboard.userRank);
      setLoading(false);
      return;
    }
    if (!user || isEarnedHidden || isEarnedDisabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    dataService
      .getLeaderboard()
      .then((res) => {
        setLeaderboard(res.entries);
        setRankStats(res.userRank);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [user, user?.balance, user?.xp, previewLeaderboard, isEarnedHidden, isEarnedDisabled]);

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

  return (
    <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-5 mb-5">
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
      </div>

      {tab === 'earned' && !isEarnedHidden && !isEarnedDisabled && (
        <DisplayWrapper settings={leaderboardSetting}>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4 sm:space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
              <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Global Rank</span>
                <span className="text-[0.9rem] font-semibold tabular-nums text-white">{rankStats.global}</span>
              </div>
              <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Lifetime Earned</span>
                <span className="text-[0.9rem] font-semibold tabular-nums text-[#00ff88]">
                  {rankStats.lifetimeEarnings ?? rankStats.weekly}
                </span>
              </div>
              <div className="glass-card p-2.5 sm:p-3 rounded-xl sm:rounded-2xl text-center">
                <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Surveys Done</span>
                <span className="text-[0.9rem] font-semibold tabular-nums text-[#00d4ff]">
                  {rankStats.surveysCompleted !== undefined ? rankStats.surveysCompleted.toLocaleString() : rankStats.ratio}
                </span>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase">Lifetime Earnings Leaderboard</h3>
                <span className="text-[0.65rem] text-gray-400">Ranked by all-time P earned</span>
              </div>
              {!user ? (
                <p className="text-sm text-gray-400">Sign in to view live SocialSurveys rankings.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[0.8rem]">
                    <thead>
                      <tr className="text-gray-500 text-[0.6rem] uppercase border-b border-white/10">
                        <th className="pb-3 px-2">Rank</th>
                        <th className="pb-3 px-2">User</th>
                        <th className="pb-3 px-2 text-right">Surveys</th>
                        <th className="pb-3 px-2 text-right">Lifetime Earned</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {loading ? (
                        [1, 2, 3].map((i) => (
                          <tr key={i} className="animate-pulse">
                            <td className="py-3 px-2 h-10 bg-white/5 rounded-l-lg" />
                            <td className="py-3 px-2 h-10 bg-white/5" />
                            <td className="py-3 px-2 h-10 bg-white/5" />
                            <td className="py-3 px-2 h-10 bg-white/5 rounded-r-lg" />
                          </tr>
                        ))
                      ) : (
                        leaderboard.map((entry) => (
                          <tr
                            key={`${entry.rank}-${entry.username}`}
                            className={`transition-colors ${entry.isUser ? 'bg-[#eb008b]/12' : 'hover:bg-white/5'}`}
                          >
                            <td className="py-3 px-2 font-semibold tabular-nums">
                              {entry.rank === 1 ? '🥇 1' : entry.rank === 2 ? '🥈 2' : entry.rank === 3 ? '🥉 3' : `#${entry.rank}`}
                            </td>
                            <td className="py-3 px-2 font-semibold">
                              <span>{entry.username}</span>
                              {entry.level !== undefined && (
                                <span className="text-[0.65rem] tabular-nums text-gray-400 ml-2">
                                  L{entry.level}
                                </span>
                              )}
                              {entry.isUser && <span className="text-[#eb008b] text-[0.6rem] ml-1.5">(You)</span>}
                            </td>
                            <td className="py-3 px-2 text-right tabular-nums text-gray-300">
                              {entry.surveysCompleted !== undefined ? entry.surveysCompleted.toLocaleString() : '—'}
                            </td>
                            <td className="py-3 px-2 text-right font-bold tabular-nums text-[#eb008b]">
                              {entry.earnings}
                            </td>
                          </tr>
                        ))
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
                                {entry.rank === 1 ? '🥇 1' : entry.rank === 2 ? '🥈 2' : entry.rank === 3 ? '🥉 3' : `#${entry.rank}`}
                              </td>
                              <td className="py-3 px-2 font-semibold whitespace-nowrap">
                                <span>{entry.username}</span>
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
