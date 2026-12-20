import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Flame, RefreshCw, Swords, TrendingUp } from 'lucide-react';
import { dataService } from '../../services/dataService';
import type { AnalyticsTimeframe, UserAnalyticsSnapshot, UserProfile } from '../../types';

interface UserAnalyticsProps {
  user: UserProfile | null;
  previewAnalytics?: UserAnalyticsSnapshot;
}

const TIMEFRAMES: Array<{ id: AnalyticsTimeframe; label: string }> = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'all', label: 'All Time' },
];

function formatP(val: number, symbol = 'P'): string {
  const n = Math.trunc(val);
  if (n < 0) return `-${symbol}${Math.abs(n).toLocaleString()}`;
  return `${symbol}${n.toLocaleString()}`;
}

export default function UserAnalytics({ user, previewAnalytics }: UserAnalyticsProps) {
  const [timeframe, setTimeframe] = useState<AnalyticsTimeframe>(previewAnalytics?.timeframe ?? '30d');
  const [data, setData] = useState<UserAnalyticsSnapshot | null>(previewAnalytics ?? null);
  const [loading, setLoading] = useState(!previewAnalytics);
  const [error, setError] = useState<string | null>(null);
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [hoveredArenaDay, setHoveredArenaDay] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'surveys' | 'arena'>('surveys');

  const loadAnalytics = async (range: AnalyticsTimeframe) => {
    if (previewAnalytics) {
      setData(previewAnalytics);
      setLoading(false);
      setError(null);
      return;
    }
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const snap = await dataService.getUserAnalytics(range);
      setData(snap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load personal analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics(timeframe);
  }, [user?.id, user?.balance, user?.xp, timeframe, previewAnalytics]);

  const sym = data?.currencySymbol ?? 'P';

  const chartMeta = useMemo(() => {
    const series = data?.dailySeries ?? [];
    const maxAttempts = Math.max(1, ...series.map((d) => d.surveysCompleted + d.screenedOut));
    const maxEarned = Math.max(1, ...series.map((d) => d.earnedP));
    const displaySeries = series.length > 35 ? series.slice(-30) : series;
    return { series: displaySeries, maxAttempts, maxEarned };
  }, [data]);

  const activeHoverPoint = useMemo(() => {
    if (!hoveredDay) return null;
    return chartMeta.series.find((p) => p.date === hoveredDay) ?? null;
  }, [hoveredDay, chartMeta.series]);

  const arenaChartMeta = useMemo(() => {
    const series = data?.arena.dailySeries ?? [];
    const displaySeries = series.length > 35 ? series.slice(-30) : series;
    const maxEntries = Math.max(1, ...displaySeries.map((d) => d.entries));
    const maxWon = Math.max(1, ...displaySeries.map((d) => d.wonP));
    return { series: displaySeries, maxEntries, maxWon };
  }, [data]);

  const activeArenaHover = useMemo(() => {
    if (!hoveredArenaDay) return null;
    return arenaChartMeta.series.find((p) => p.date === hoveredArenaDay) ?? null;
  }, [hoveredArenaDay, arenaChartMeta.series]);

  if (!user && !previewAnalytics) {
    return (
      <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-5 sm:p-8 text-center text-sm text-gray-400">
        Sign in to view your survey performance and earnings analytics.
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-3.5 sm:space-y-4">
        <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3.5 sm:space-y-4 animate-pulse">
          <div className="h-5 w-44 bg-white/10 rounded" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-20 bg-white/5 rounded-xl" />
            ))}
          </div>
          <div className="h-36 bg-white/5 rounded-xl" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-4 sm:p-6 text-center space-y-3">
        <p className="text-sm text-red-300">{error}</p>
        <button
          type="button"
          onClick={() => loadAnalytics(timeframe)}
          className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold uppercase text-white inline-flex items-center gap-1.5"
        >
          <RefreshCw size={13} /> Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { summary, surveys, earningsBySource, engagement, arena } = data;
  const intStats = surveys.bySource.internal;
  const cpxStats = surveys.bySource.thirdPartyCpx;
  const combinedAttempts = intStats.attempts + cpxStats.attempts;
  const combinedCompleted = intStats.completed + cpxStats.completed;
  const combinedScreenedOut = intStats.screenedOut + cpxStats.screenedOut;
  const combinedFailedQuality = intStats.failedQuality + cpxStats.failedQuality;
  const combinedUserEarnedP = intStats.userEarnedP + cpxStats.userEarnedP;
  const combinedCompletionRatePct =
    combinedAttempts > 0 ? Math.round((combinedCompleted / combinedAttempts) * 1000) / 10 : 0;
  const combinedScreenOutRatePct =
    combinedAttempts > 0 ? Math.round((combinedScreenedOut / combinedAttempts) * 1000) / 10 : 0;
  const combinedAvgEarnedPerSurveyP =
    combinedCompleted > 0 ? Math.round(combinedUserEarnedP / combinedCompleted) : 0;

  const combinedSurveys = {
    attempts: combinedAttempts,
    completed: combinedCompleted,
    screenedOut: combinedScreenedOut,
    failedQuality: combinedFailedQuality,
    completionRatePct: combinedCompletionRatePct,
    screenOutRatePct: combinedScreenOutRatePct,
    userEarnedP: combinedUserEarnedP,
  };

  const totalAttempts = Math.max(0, combinedSurveys.attempts);
  const completedWidth = totalAttempts > 0 ? (combinedSurveys.completed / totalAttempts) * 100 : 0;
  const screenoutWidth = totalAttempts > 0 ? (combinedSurveys.screenedOut / totalAttempts) * 100 : 0;
  const qualityFailWidth = totalAttempts > 0 ? (combinedSurveys.failedQuality / totalAttempts) * 100 : 0;

  const combinedSurveyEarningsP = earningsBySource.internalSurveysP + earningsBySource.thirdPartyCpxP;
  const adjustedPeriodEarnedP = Math.max(0, summary.periodEarnedP - earningsBySource.simulatedSurveysP);

  const channelRows = [
    {
      key: 'surveys',
      label: 'Surveys',
      stats: combinedSurveys,
    },
  ];

  const earningSources = [
    { label: 'Surveys', amount: combinedSurveyEarningsP, tone: 'text-[#00d4ff]' },
    { label: 'Perks & Streaks', amount: earningsBySource.perksP, tone: 'text-[#00ff88]' },
    { label: 'Milestone Level Rewards', amount: earningsBySource.levelRewardsP, tone: 'text-amber-300' },
    { label: 'Referrals', amount: earningsBySource.referralsP, tone: 'text-emerald-300' },
  ];

  return (
    <div className="space-y-3.5 sm:space-y-5">
      {/* Header & Timeframe Selector */}
      <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3.5 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-[0.65rem] font-extrabold uppercase tracking-widest text-[#00d4ff] flex items-center gap-1.5">
              <BarChart3 size={13} /> Personal Telemetry
            </span>
            <h2 className="text-lg font-extrabold tracking-tight text-white mt-0.5">
              {activeSection === 'surveys' ? 'Survey & Earnings Analytics' : 'Arena & Games Analytics'}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label="Analytics timeframe"
              className="inline-flex items-center gap-1 p-1 bg-black/40 border border-white/10 rounded-xl"
            >
              {TIMEFRAMES.map((tf) => {
                const active = timeframe === tf.id;
                return (
                  <button
                    key={tf.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={Boolean(previewAnalytics)}
                    onClick={() => setTimeframe(tf.id)}
                    className={`px-2.5 py-1 rounded-lg text-[0.7rem] font-bold transition-colors whitespace-nowrap ${
                      active ? 'bg-[#eb008b] text-white' : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    {tf.label}
                  </button>
                );
              })}
            </div>

            {!previewAnalytics && (
              <button
                type="button"
                onClick={() => loadAnalytics(timeframe)}
                aria-label="Refresh analytics"
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white transition-colors"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              </button>
            )}
          </div>
        </div>

        {/* Section Switcher */}
        <div
          role="tablist"
          aria-label="Personal analytics section"
          className="inline-flex items-center gap-1 p-1 bg-black/40 border border-white/10 rounded-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'surveys'}
            onClick={() => setActiveSection('surveys')}
            className={`px-3 py-1.5 rounded-lg text-[0.7rem] font-bold transition-colors whitespace-nowrap ${
              activeSection === 'surveys' ? 'bg-[#00d4ff] text-black' : 'text-gray-400 hover:text-white'
            }`}
          >
            Surveys &amp; Earnings
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'arena'}
            onClick={() => setActiveSection('arena')}
            className={`px-3 py-1.5 rounded-lg text-[0.7rem] font-bold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
              activeSection === 'arena' ? 'bg-[#b500ff] text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Swords size={12} /> Arena &amp; Games
          </button>
        </div>

        {/* Top KPI Strip */}
        {activeSection === 'surveys' ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 pt-3 border-t border-white/10">
            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 block">Lifetime Earned</span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-[#00ff88] block">
                {formatP(summary.lifetimeEarnedP, sym)}
              </span>
              <span className="text-[0.65rem] text-gray-400 font-mono tabular-nums block">
                Period: {formatP(adjustedPeriodEarnedP, sym)} &middot; +{summary.periodXp.toLocaleString()} XP
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 block">Surveys Successful</span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-white block">
                {combinedSurveys.completed.toLocaleString()}
                <span className="text-xs text-gray-400 font-normal ml-1.5">
                  / {combinedSurveys.attempts.toLocaleString()} attempts
                </span>
              </span>
              <span className="text-[0.65rem] text-[#00d4ff] font-mono tabular-nums block">
                {combinedSurveys.completionRatePct}% completion rate
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 block">Screened Out</span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-amber-300 block">
                {combinedSurveys.screenedOut.toLocaleString()}
              </span>
              <span className="text-[0.65rem] text-gray-400 font-mono tabular-nums block">
                {combinedSurveys.screenOutRatePct}% screen-out &middot; {combinedSurveys.failedQuality} quality fail
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 block">Balance &amp; Cashouts</span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-[#eb008b] block">
                {formatP(summary.currentBalanceP, sym)}
              </span>
              <span className="text-[0.65rem] text-gray-400 font-mono tabular-nums block">
                Paid {formatP(summary.totalWithdrawnP, sym)} &middot; Pending {formatP(summary.pendingPayoutP, sym)}
              </span>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 pt-3 border-t border-white/10">
            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 block">Matches Played</span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-white block">
                {arena.matchesPlayed.toLocaleString()}
                <span className="text-xs text-gray-400 font-normal ml-1.5">
                  / {(arena.settledMatches ?? 0).toLocaleString()} settled
                </span>
              </span>
              <span className="text-[0.65rem] text-gray-400 font-mono tabular-nums block">
                {(arena.entriesRefunded ?? 0).toLocaleString()} refunded
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 block">Win Rate &amp; Rank</span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-[#00d4ff] block">
                {arena.winRatePct ?? 0}%
              </span>
              <span className="text-[0.65rem] text-gray-400 font-mono tabular-nums block">
                Best #{arena.bestRank ?? '—'} &middot; Avg #{arena.avgRank ?? '—'}
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 block">Net P (Won / Spent)</span>
              <span
                className={`text-xl font-extrabold font-mono tabular-nums block ${
                  arena.netP >= 0 ? 'text-[#00ff88]' : 'text-red-400'
                }`}
              >
                {formatP(arena.netP, sym)}
              </span>
              <span className="text-[0.65rem] text-gray-400 font-mono tabular-nums block">
                {formatP(arena.totalPayoutP, sym)} / {formatP(arena.totalWageredP, sym)}
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 block">XP &amp; Best Score</span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-[#eb008b] block">
                +{(arena.totalXpWon ?? 0).toLocaleString()} XP
              </span>
              <span className="text-[0.65rem] text-gray-400 font-mono tabular-nums block">
                Best Score: {arena.bestScore !== null && arena.bestScore !== undefined ? arena.bestScore.toLocaleString() : '—'}
              </span>
            </div>
          </div>
        )}
      </div>

      {activeSection === 'surveys' && (
        <>

      {/* Survey Funnel & Channel Breakdown */}
      <div className="glass-card rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3.5 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
              Survey Outcomes
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">
              Total attempts, completions, screen-outs, and quality checks.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-gray-300">
            Avg / Successful: <strong className="text-[#00ff88]">{formatP(combinedAvgEarnedPerSurveyP, sym)}</strong>
          </span>
        </div>

        {/* Stacked Outcome Proportion Bar */}
        <div className="space-y-2">
          <div className="h-2.5 w-full rounded-full bg-white/5 overflow-hidden flex">
            {totalAttempts > 0 ? (
              <>
                <div
                  style={{ width: `${completedWidth}%` }}
                  className="bg-[#00ff88] h-full transition-all"
                  title={`Successful: ${combinedSurveys.completed}`}
                />
                <div
                  style={{ width: `${screenoutWidth}%` }}
                  className="bg-amber-400 h-full transition-all"
                  title={`Screened Out: ${combinedSurveys.screenedOut}`}
                />
                <div
                  style={{ width: `${qualityFailWidth}%` }}
                  className="bg-red-400 h-full transition-all"
                  title={`Failed Quality: ${combinedSurveys.failedQuality}`}
                />
              </>
            ) : (
              <div className="w-full h-full bg-white/10" />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[0.7rem] text-gray-300 font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#00ff88]" />
              Successful: {combinedSurveys.completed} ({combinedSurveys.completionRatePct}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              Screened Out: {combinedSurveys.screenedOut} ({combinedSurveys.screenOutRatePct}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-red-400" />
              Quality Fail: {combinedSurveys.failedQuality}
            </span>
          </div>
        </div>

        {/* Channel Table */}
        <div className="overflow-x-auto border-t border-white/10 pt-3">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-[0.65rem] uppercase tracking-wider text-gray-400 border-b border-white/10">
                <th className="py-2 pr-3">Source</th>
                <th className="py-2 px-2 text-right">Attempts</th>
                <th className="py-2 px-2 text-right">Success</th>
                <th className="py-2 px-2 text-right">Screen Out</th>
                <th className="py-2 px-2 text-right">Success %</th>
                <th className="py-2 pl-2 text-right">Earned</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-mono tabular-nums">
              {channelRows.map((row) => (
                <tr key={row.key} className="hover:bg-white/[0.03] transition-colors">
                  <td className="py-2.5 pr-3 font-sans">
                    <div className="font-semibold text-white">{row.label}</div>
                  </td>
                  <td className="py-2.5 px-2 text-right text-gray-200">{row.stats.attempts}</td>
                  <td className="py-2.5 px-2 text-right text-[#00ff88] font-semibold">{row.stats.completed}</td>
                  <td className="py-2.5 px-2 text-right text-amber-300">{row.stats.screenedOut}</td>
                  <td className="py-2.5 px-2 text-right text-gray-300">{row.stats.completionRatePct}%</td>
                  <td className="py-2.5 pl-2 text-right text-[#00d4ff] font-semibold">
                    {formatP(row.stats.userEarnedP, sym)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily Activity Trend Chart */}
      <div className="glass-card rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3 sm:space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
              <TrendingUp size={14} className="text-[#00d4ff]" /> Daily Activity Trend
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">
              Hover or tap a day to inspect completions, screen-outs, and earnings.
            </p>
          </div>
          {activeHoverPoint ? (
            <div className="text-xs font-mono tabular-nums text-gray-200">
              <strong className="text-white">{activeHoverPoint.date}</strong> &middot;{' '}
              <span className="text-[#00ff88]">{activeHoverPoint.surveysCompleted} ok</span> &middot;{' '}
              <span className="text-amber-300">{activeHoverPoint.screenedOut} screenout</span> &middot;{' '}
              <span className="text-[#00d4ff]">{formatP(activeHoverPoint.earnedP, sym)}</span>
            </div>
          ) : (
            <div className="text-[0.7rem] text-gray-400 font-mono tabular-nums">
              Showing {chartMeta.series.length} days
            </div>
          )}
        </div>

        <div className="h-36 flex items-end gap-1 pt-2 border-b border-white/10 pb-1">
          {chartMeta.series.map((pt) => {
            const totalDay = pt.surveysCompleted + pt.screenedOut;
            const heightPct =
              totalDay > 0
                ? Math.max(12, Math.round((totalDay / chartMeta.maxAttempts) * 100))
                : pt.earnedP > 0
                  ? Math.max(10, Math.round((pt.earnedP / chartMeta.maxEarned) * 65))
                  : 4;
            const isSelected = hoveredDay === pt.date;
            return (
              <button
                key={pt.date}
                type="button"
                onMouseEnter={() => setHoveredDay(pt.date)}
                onFocus={() => setHoveredDay(pt.date)}
                onClick={() => setHoveredDay(pt.date)}
                aria-label={`${pt.date}: ${pt.surveysCompleted} completed, ${pt.screenedOut} screened out, ${formatP(pt.earnedP, sym)} earned`}
                className="flex-1 h-full flex flex-col justify-end items-center group focus:outline-none"
              >
                <div
                  style={{ height: `${heightPct}%` }}
                  className={`w-full max-w-[16px] rounded-t transition-all ${
                    totalDay === 0 && pt.earnedP === 0
                      ? 'bg-white/10'
                      : pt.screenedOut > pt.surveysCompleted
                        ? 'bg-amber-400/80 group-hover:bg-amber-300'
                        : 'bg-[#00d4ff]/80 group-hover:bg-[#00ff88]'
                  } ${isSelected ? 'ring-1 ring-white' : ''}`}
                />
              </button>
            );
          })}
        </div>
        <div className="flex justify-between text-[0.65rem] font-mono tabular-nums text-gray-500">
          <span>{chartMeta.series[0]?.date ?? ''}</span>
          <span>{chartMeta.series[chartMeta.series.length - 1]?.date ?? ''}</span>
        </div>
      </div>

      {/* Earnings Split + Engagement + Arena Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-5">
        <div className="glass-card rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
            Period Earnings Breakdown
          </h3>
          <div className="divide-y divide-white/5 text-xs">
            {earningSources.map((item) => (
              <div key={item.label} className="py-2 flex items-center justify-between gap-2">
                <span className="text-gray-300">{item.label}</span>
                <span className={`font-mono tabular-nums font-bold ${item.tone}`}>
                  {formatP(item.amount, sym)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-3.5 sm:space-y-5">
          <div className="glass-card rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
              <Flame size={14} className="text-[#eb008b]" /> Engagement &amp; Profile
            </h3>
            <div className="grid grid-cols-2 gap-y-3 gap-x-4 text-xs pt-1 border-t border-white/10">
              <div>
                <span className="text-gray-400 block text-[0.65rem] uppercase">Current Streak</span>
                <span className="font-mono tabular-nums font-bold text-white text-sm">
                  {engagement.currentStreakDays}d
                </span>
                <span className="text-gray-500 text-[0.65rem] ml-1.5 font-mono tabular-nums">
                  (Best {engagement.longestStreakDays}d)
                </span>
              </div>
              <div>
                <span className="text-gray-400 block text-[0.65rem] uppercase">Active Check-In Days</span>
                <span className="font-mono tabular-nums font-bold text-white text-sm">
                  {engagement.activeCheckinDays}
                </span>
              </div>
              <div>
                <span className="text-gray-400 block text-[0.65rem] uppercase">Perks &amp; Referrals</span>
                <span className="font-mono tabular-nums font-bold text-[#00ff88] text-sm">
                  {engagement.perksClaimed} perks
                </span>
                <span className="text-gray-500 text-[0.65rem] ml-1.5 font-mono tabular-nums">
                  &middot; {engagement.referralsCount} refs
                </span>
              </div>
              <div>
                <span className="text-gray-400 block text-[0.65rem] uppercase">Profile Match Score</span>
                <span className="font-mono tabular-nums font-bold text-[#00d4ff] text-sm">
                  {engagement.profileCompletenessPct}%
                </span>
              </div>
            </div>
          </div>

          <div className="glass-card rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                <Swords size={14} className="text-[#b500ff]" /> Challenge Arena Snapshot
              </h3>
              <button
                type="button"
                onClick={() => setActiveSection('arena')}
                className="text-[0.65rem] font-bold uppercase text-[#00d4ff] hover:text-white transition-colors"
              >
                Full Stats →
              </button>
            </div>
            {arena.matchesPlayed > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-white/10 text-xs font-mono tabular-nums">
                <div>
                  <span className="text-[0.65rem] text-gray-400 uppercase block font-sans">Matches</span>
                  <strong className="text-white">{arena.matchesPlayed}</strong>
                </div>
                <div>
                  <span className="text-[0.65rem] text-gray-400 uppercase block font-sans">Win Rate</span>
                  <strong className="text-[#00d4ff]">{arena.winRatePct ?? 0}%</strong>
                </div>
                <div>
                  <span className="text-[0.65rem] text-gray-400 uppercase block font-sans">XP Won</span>
                  <strong className="text-[#eb008b]">+{(arena.totalXpWon ?? 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span className="text-[0.65rem] text-gray-400 uppercase block font-sans">Arena Net</span>
                  <strong className={arena.netP >= 0 ? 'text-[#00ff88]' : 'text-red-400'}>
                    {formatP(arena.netP, sym)}
                  </strong>
                </div>
              </div>
            ) : (
              <p className="text-xs text-gray-400 pt-1">
                Enter your first Challenge Arena competition to track win rates, XP earned, net P/L, and Tile-Clearing Blitz stats here.
              </p>
            )}
          </div>
        </div>
      </div>
        </>
      )}

      {activeSection === 'arena' && (
        <div className="space-y-3.5 sm:space-y-5">
          {arena.matchesPlayed === 0 ? (
            <div className="glass-card rounded-2xl sm:rounded-[20px] p-5 sm:p-8 text-center space-y-2">
              <Swords size={22} className="text-[#b500ff] mx-auto" />
              <h3 className="text-sm font-extrabold uppercase text-white">No Arena Matches Yet</h3>
              <p className="text-xs text-gray-400">
                Join a Challenge Arena competition to unlock daily activity charts, format breakdowns, and Tile-Clearing Blitz telemetry.
              </p>
            </div>
          ) : (
            <>
              {/* Daily Arena Activity */}
              <div className="glass-card rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3 sm:space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                      <TrendingUp size={14} className="text-[#b500ff]" /> Daily Arena Activity
                    </h3>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Hover or tap a day to inspect matches entered, prizes won, and XP earned.
                    </p>
                  </div>
                  {activeArenaHover ? (
                    <div className="text-xs font-mono tabular-nums text-gray-200">
                      <strong className="text-white">{activeArenaHover.date}</strong> &middot;{' '}
                      <span className="text-[#b500ff]">{activeArenaHover.entries} played</span> &middot;{' '}
                      <span className="text-[#00ff88]">{formatP(activeArenaHover.wonP, sym)}</span> &middot;{' '}
                      <span className="text-[#eb008b]">+{activeArenaHover.xpWon} XP</span>
                    </div>
                  ) : (
                    <div className="text-[0.7rem] text-gray-400 font-mono tabular-nums">
                      Showing {arenaChartMeta.series.length} days
                    </div>
                  )}
                </div>

                <div className="h-32 flex items-end gap-1 pt-2 border-b border-white/10 pb-1">
                  {arenaChartMeta.series.map((pt) => {
                    const heightPct =
                      pt.entries > 0
                        ? Math.max(14, Math.round((pt.entries / arenaChartMeta.maxEntries) * 100))
                        : pt.wonP > 0
                          ? Math.max(10, Math.round((pt.wonP / arenaChartMeta.maxWon) * 65))
                          : 4;
                    const isSelected = hoveredArenaDay === pt.date;
                    return (
                      <button
                        key={pt.date}
                        type="button"
                        onMouseEnter={() => setHoveredArenaDay(pt.date)}
                        onFocus={() => setHoveredArenaDay(pt.date)}
                        onClick={() => setHoveredArenaDay(pt.date)}
                        aria-label={`${pt.date}: ${pt.entries} matches, ${formatP(pt.wonP, sym)} won`}
                        className="flex-1 h-full flex flex-col justify-end items-center group focus:outline-none"
                      >
                        <div
                          style={{ height: `${heightPct}%` }}
                          className={`w-full max-w-[16px] rounded-t transition-all ${
                            pt.entries === 0 && pt.wonP === 0
                              ? 'bg-white/10'
                              : 'bg-[#b500ff]/80 group-hover:bg-[#eb008b]'
                          } ${isSelected ? 'ring-1 ring-white' : ''}`}
                        />
                      </button>
                    );
                  })}
                </div>
                <div className="flex justify-between text-[0.65rem] font-mono tabular-nums text-gray-500">
                  <span>{arenaChartMeta.series[0]?.date ?? ''}</span>
                  <span>{arenaChartMeta.series[arenaChartMeta.series.length - 1]?.date ?? ''}</span>
                </div>
              </div>

              {/* Mode Format Breakdown */}
              {(arena.byFormat ?? []).length > 0 && (
                <div className="glass-card rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3">
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                    Performance by Mode Format
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-[0.65rem] uppercase tracking-wider text-gray-400 border-b border-white/10">
                          <th className="py-2 pr-3">Format</th>
                          <th className="py-2 px-2 text-right">Entries</th>
                          <th className="py-2 px-2 text-right">Wins</th>
                          <th className="py-2 px-2 text-right">Win %</th>
                          <th className="py-2 px-2 text-right">Spent</th>
                          <th className="py-2 px-2 text-right">Won</th>
                          <th className="py-2 pl-2 text-right">XP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                        {(arena.byFormat ?? []).map((row) => (
                          <tr key={row.format} className="hover:bg-white/[0.03]">
                            <td className="py-2.5 pr-3 font-sans font-semibold text-white">{row.label}</td>
                            <td className="py-2.5 px-2 text-right text-gray-200">{row.entries}</td>
                            <td className="py-2.5 px-2 text-right text-[#00d4ff]">{row.wins}</td>
                            <td className="py-2.5 px-2 text-right text-gray-300">{row.winRatePct}%</td>
                            <td className="py-2.5 px-2 text-right text-gray-300">{formatP(row.totalEntryFeesP, sym)}</td>
                            <td className="py-2.5 px-2 text-right text-[#00ff88] font-semibold">
                              {formatP(row.totalPrizesP, sym)}
                            </td>
                            <td className="py-2.5 pl-2 text-right text-[#eb008b] font-semibold">
                              +{row.totalXpWon.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Tile-Clearing Blitz Personal Stats */}
              {arena.tileBlitz && arena.tileBlitz.runsAnalyzed > 0 && (
                <div className="glass-card rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3 sm:space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#00d4ff]">
                        Tile-Clearing Blitz Stats
                      </h3>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Verified scores, speed multipliers, chain clears, and move efficiency.
                      </p>
                    </div>
                    <span className="text-[0.65rem] font-mono tabular-nums text-gray-400">
                      {arena.tileBlitz.runsAnalyzed} runs &middot; {arena.tileBlitz.completedRuns} finished &middot;{' '}
                      {arena.tileBlitz.earlyExits} early exits
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 text-xs font-mono tabular-nums">
                    <div className="rounded-xl bg-black/30 border border-white/10 p-2.5 sm:p-3">
                      <span className="text-[0.6rem] uppercase font-sans text-gray-400 block">Best / Avg Score</span>
                      <strong className="text-white text-sm">
                        {arena.tileBlitz.bestScore.toLocaleString()}
                      </strong>
                      <span className="text-[0.6rem] text-[#00d4ff] block">
                        Avg {arena.tileBlitz.avgScore.toLocaleString()} &middot; Med {arena.tileBlitz.medianScore.toLocaleString()}
                      </span>
                    </div>
                    <div className="rounded-xl bg-black/30 border border-white/10 p-2.5 sm:p-3">
                      <span className="text-[0.6rem] uppercase font-sans text-gray-400 block">Speed Multiplier</span>
                      <strong className="text-[#eb008b] text-sm">
                        {arena.tileBlitz.bestMultiplier.toFixed(2)}x peak
                      </strong>
                      <span className="text-[0.6rem] text-gray-400 block">
                        Avg {arena.tileBlitz.avgMultiplier.toFixed(2)}x &middot; Chain {arena.tileBlitz.maxChain}
                      </span>
                    </div>
                    <div className="rounded-xl bg-black/30 border border-white/10 p-2.5 sm:p-3">
                      <span className="text-[0.6rem] uppercase font-sans text-gray-400 block">Move Accuracy</span>
                      <strong className="text-[#00ff88] text-sm">{arena.tileBlitz.moveAccuracyPct}%</strong>
                      <span className="text-[0.6rem] text-gray-400 block">
                        {arena.tileBlitz.totalClearedTiles.toLocaleString()} tiles cleared
                      </span>
                    </div>
                    <div className="rounded-xl bg-black/30 border border-white/10 p-2.5 sm:p-3">
                      <span className="text-[0.6rem] uppercase font-sans text-gray-400 block">Avg Run Time</span>
                      <strong className="text-white text-sm">{arena.tileBlitz.avgElapsedSec}s</strong>
                      <span className="text-[0.6rem] text-gray-400 block">
                        Avg {arena.tileBlitz.avgClearedTiles} tiles &middot; {arena.tileBlitz.avgReshuffles} reshuffles
                      </span>
                    </div>
                  </div>

                  {arena.tileBlitz.byControlMode.length > 0 && (
                    <div className="overflow-x-auto border-t border-white/10 pt-3">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="text-[0.6rem] uppercase tracking-wider text-gray-400 border-b border-white/10">
                            <th className="py-1.5 pr-3">Control Mode</th>
                            <th className="py-1.5 px-2 text-right">Runs</th>
                            <th className="py-1.5 px-2 text-right">Avg Score</th>
                            <th className="py-1.5 px-2 text-right">Best Score</th>
                            <th className="py-1.5 px-2 text-right">Avg Mult</th>
                            <th className="py-1.5 pl-2 text-right">Accuracy</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                          {arena.tileBlitz.byControlMode.map((cm) => (
                            <tr key={cm.mode} className="hover:bg-white/[0.03]">
                              <td className="py-1.5 pr-3 font-sans font-semibold text-white uppercase">{cm.mode}</td>
                              <td className="py-1.5 px-2 text-right text-gray-200">{cm.runs}</td>
                              <td className="py-1.5 px-2 text-right text-[#00d4ff]">{cm.avgScore.toLocaleString()}</td>
                              <td className="py-1.5 px-2 text-right text-white">{cm.bestScore.toLocaleString()}</td>
                              <td className="py-1.5 px-2 text-right text-[#eb008b]">{cm.avgMultiplier.toFixed(2)}x</td>
                              <td className="py-1.5 pl-2 text-right text-[#00ff88]">{cm.moveAccuracyPct}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
