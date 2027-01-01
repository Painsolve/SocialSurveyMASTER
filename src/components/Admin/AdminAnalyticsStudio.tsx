import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Globe, Layers, RefreshCw, ShieldAlert, Swords, TrendingUp, Users } from 'lucide-react';
import { dataService } from '../../services/dataService';
import InfoHint from './InfoHint';
import type {
  AnalyticsTimeframe,
  GlobalAnalyticsSnapshot,
  PlatformAnalyticsSnapshot,
  TreasuryHealthStatus,
} from '../../types';

interface AdminAnalyticsStudioProps {
  selectedPlatform: string;
  isSuperAdmin: boolean;
  onSelectPlatform?: (platformId: string) => void;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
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

function healthText(status: TreasuryHealthStatus): { label: string; className: string } {
  switch (status) {
    case 'empty':
      return { label: 'Empty', className: 'text-red-400' };
    case 'low':
      return { label: 'Low', className: 'text-orange-300' };
    case 'getting_low':
      return { label: 'Getting Low', className: 'text-amber-300' };
    default:
      return { label: 'Healthy', className: 'text-[#00ff88]' };
  }
}

export default function AdminAnalyticsStudio({
  selectedPlatform,
  isSuperAdmin,
  onSelectPlatform,
  onNotify,
}: AdminAnalyticsStudioProps) {
  const [scope, setScope] = useState<'platform' | 'global'>(isSuperAdmin ? 'global' : 'platform');
  const [timeframe, setTimeframe] = useState<AnalyticsTimeframe>('30d');
  const [platformData, setPlatformData] = useState<PlatformAnalyticsSnapshot | null>(null);
  const [globalData, setGlobalData] = useState<GlobalAnalyticsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [hoveredArenaDay, setHoveredArenaDay] = useState<string | null>(null);

  useEffect(() => {
    if (!isSuperAdmin && scope === 'global') {
      setScope('platform');
    }
  }, [isSuperAdmin, scope]);

  const loadSnapshot = async () => {
    setLoading(true);
    setError(null);
    setHoveredDay(null);
    setHoveredArenaDay(null);
    try {
      if (scope === 'global' && isSuperAdmin) {
        const res = await dataService.getAdminGlobalAnalytics(timeframe);
        setGlobalData(res);
      } else {
        const res = await dataService.getAdminPlatformAnalytics(selectedPlatform, timeframe);
        setPlatformData(res);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load analytics.';
      setError(msg);
      onNotify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSnapshot();
  }, [scope, selectedPlatform, timeframe, isSuperAdmin]);

  const activeData = scope === 'global' && isSuperAdmin ? globalData : platformData;
  const sym = scope === 'platform' ? platformData?.currencySymbol ?? 'P' : 'P';

  const chartMeta = useMemo(() => {
    const series = activeData?.dailySeries ?? [];
    const displaySeries = series.length > 35 ? series.slice(-30) : series;
    const maxAttempts = Math.max(1, ...displaySeries.map((d) => d.totalAttempts));
    return { series: displaySeries, maxAttempts };
  }, [activeData]);

  const hoveredPoint = useMemo(() => {
    if (!hoveredDay) return null;
    return chartMeta.series.find((p) => p.date === hoveredDay) ?? null;
  }, [hoveredDay, chartMeta.series]);

  const arenaChartMeta = useMemo(() => {
    const series = activeData?.arena.dailySeries ?? [];
    const displaySeries = series.length > 35 ? series.slice(-30) : series;
    const maxEntries = Math.max(1, ...displaySeries.map((d) => d.entries));
    const maxWon = Math.max(1, ...displaySeries.map((d) => d.wonP));
    return { series: displaySeries, maxEntries, maxWon };
  }, [activeData]);

  const hoveredArenaPoint = useMemo(() => {
    if (!hoveredArenaDay) return null;
    return arenaChartMeta.series.find((p) => p.date === hoveredArenaDay) ?? null;
  }, [hoveredArenaDay, arenaChartMeta.series]);

  return (
    <div className="space-y-5">
      {/* Control Header */}
      <div className="glass-card-purple rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-[0.65rem] font-extrabold uppercase tracking-widest text-[#00d4ff] flex items-center gap-1.5">
              <BarChart3 size={13} />
              {scope === 'global' ? 'Cross-Platform Global Telemetry' : `${selectedPlatform.toUpperCase()} Platform Telemetry`}
            </span>
            <h2 className="text-lg font-extrabold tracking-tight text-white mt-0.5">
              {scope === 'global' ? 'Global Survey & Economy Analytics' : 'Platform Survey & Economy Analytics'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Scope Toggle (Super Admin Only) */}
            {isSuperAdmin && (
              <div className="flex items-center gap-1.5">
                <InfoHint
                  label="Analytics Scope"
                  text="Global aggregates metrics across every tenant platform; Platform isolates users, revenue, surveys, and treasury reserve for the selected site."
                />
                <div
                  role="tablist"
                  aria-label="Analytics scope"
                  className="inline-flex items-center gap-1 p-1 bg-black/50 border border-white/10 rounded-xl"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scope === 'global'}
                    onClick={() => setScope('global')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      scope === 'global' ? 'bg-[#00d4ff] text-black' : 'text-gray-300 hover:text-white'
                    }`}
                  >
                    <Globe size={13} /> Global
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scope === 'platform'}
                    onClick={() => setScope('platform')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      scope === 'platform' ? 'bg-[#b500ff] text-white' : 'text-gray-300 hover:text-white'
                    }`}
                  >
                    <Layers size={13} /> {selectedPlatform.toUpperCase()}
                  </button>
                </div>
              </div>
            )}

            {/* Timeframe Selector */}
            <div
              role="tablist"
              aria-label="Analytics timeframe"
              className="inline-flex items-center gap-1 p-1 bg-black/50 border border-white/10 rounded-xl"
            >
              {TIMEFRAMES.map((tf) => {
                const active = timeframe === tf.id;
                return (
                  <button
                    key={tf.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTimeframe(tf.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                      active ? 'bg-[#eb008b] text-white' : 'text-gray-300 hover:text-white'
                    }`}
                  >
                    {tf.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={loadSnapshot}
              aria-label="Refresh admin analytics"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white transition-colors"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Loading Skeleton */}
        {loading && !activeData && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-white/10 animate-pulse">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-20 bg-white/5 rounded-xl" />
            ))}
          </div>
        )}

        {/* Error State */}
        {error && !activeData && (
          <div className="pt-4 border-t border-white/10 text-center space-y-2">
            <p className="text-xs text-red-300">{error}</p>
            <button
              type="button"
              onClick={loadSnapshot}
              className="px-3.5 py-1.5 rounded-xl bg-white/10 text-xs font-bold uppercase text-white"
            >
              Retry
            </button>
          </div>
        )}

        {/* Primary KPI Strip */}
        {activeData && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-white/10">
            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 flex items-center gap-1">
                <Users size={11} className="text-[#00d4ff]" />
                {scope === 'global' ? 'Global Users' : 'Platform Users'}
                <InfoHint
                  label="Active User Cohorts"
                  text="DAU = unique members active in the last 24h; WAU = last 7 days; MAU = last 30 days. '+new' counts registrations inside the selected timeframe."
                />
              </span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-white block">
                {activeData.summary.totalUsers.toLocaleString()}
                <span className="text-xs font-normal text-[#00ff88] ml-1.5">
                  +{activeData.summary.newUsersInRange} new
                </span>
              </span>
              <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 block">
                DAU {activeData.summary.dau} &middot; WAU {activeData.summary.wau} &middot; MAU {activeData.summary.mau}
              </span>
            </div>

            {(() => {
              const intCh = activeData.surveys.bySource.internal;
              const cpxCh = activeData.surveys.bySource.thirdPartyCpx;
              const liveAttempts = intCh.attempts + cpxCh.attempts;
              const liveCompleted = intCh.completed + cpxCh.completed;
              const liveScreenOut = intCh.screenedOut + cpxCh.screenedOut;
              const liveFailed = intCh.failedQuality + cpxCh.failedQuality;
              const liveOkPct = liveAttempts > 0 ? Math.round((liveCompleted / liveAttempts) * 1000) / 10 : 0;
              return (
                <div className="space-y-1">
                  <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 flex items-center gap-1">
                    Survey Collective
                    <InfoHint
                      label="Survey Collective"
                      text="Combined live funnel across Internal Surveys and 3rd-Party CPX callbacks (excludes simulated catalog demos). ok% = Completed / Total Attempts."
                    />
                  </span>
                  <span className="text-xl font-extrabold font-mono tabular-nums text-[#00ff88] block">
                    {liveCompleted.toLocaleString()}
                    <span className="text-xs font-normal text-gray-400 ml-1.5">
                      / {liveAttempts.toLocaleString()} attempts
                    </span>
                  </span>
                  <span className="text-[0.65rem] font-mono tabular-nums text-gray-300 block">
                    {liveOkPct}% ok &middot;{' '}
                    <span className="text-amber-300">{liveScreenOut} screenout</span> &middot;{' '}
                    <span className="text-red-300">{liveFailed} fail</span>
                  </span>
                </div>
              );
            })()}

            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 flex items-center gap-1">
                Period Economy Flow
                <InfoHint
                  label="Period Economy Flow"
                  text="'user' shows net P credited to users in this timeframe across surveys, boosters, and rewards. 'Platform Rev' is net margin retained from 3P callbacks and Arena rake."
                />
              </span>
              <span className="text-xl font-extrabold font-mono tabular-nums text-[#00d4ff] block">
                {formatP(activeData.summary.totalUserEarnedP, sym)}
                <span className="text-xs font-normal text-gray-400 ml-1.5">user</span>
              </span>
              <span className="text-[0.65rem] font-mono tabular-nums text-gray-300 block">
                Platform Rev: <strong className="text-[#eb008b]">{formatP(activeData.summary.totalPlatformEarnedP, sym)}</strong>
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-[0.65rem] uppercase tracking-wider text-gray-400 flex items-center gap-1">
                {scope === 'global' ? 'Global Reserves & Payouts' : 'Treasury & Payouts'}
                <InfoHint
                  label="Reserves & Master Balance"
                  text="Top figure is Available Reserve (Master Balance minus all user wallets, cashout queue, and Arena escrow). Health status compares against your warning thresholds."
                />
              </span>
              {scope === 'global' && globalData ? (
                <>
                  <span className="text-xl font-extrabold font-mono tabular-nums text-white block">
                    {formatP(globalData.summary.totalAvailableBalanceP, sym)}
                  </span>
                  <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 block">
                    Master {formatP(globalData.summary.totalMasterBalanceP, sym)} &middot; Paid{' '}
                    {formatP(globalData.summary.totalPayoutsPaidP, sym)}
                  </span>
                </>
              ) : platformData ? (
                <>
                  <span className="text-xl font-extrabold font-mono tabular-nums text-white block">
                    {formatP(platformData.treasury.availableBalanceP, sym)}
                    <span className={`text-xs ml-2 ${healthText(platformData.treasury.healthStatus).className}`}>
                      {healthText(platformData.treasury.healthStatus).label}
                    </span>
                  </span>
                  <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 block">
                    Master {formatP(platformData.treasury.masterBalanceP, sym)} &middot; Pending{' '}
                    {formatP(platformData.summary.pendingPayoutsP, sym)}
                  </span>
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {activeData && (
        <>
          {/* Survey Funnel & Channel Breakdown */}
          <div className="glass-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                  Collective Survey Funnel &amp; Channels
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Aggregated across Internal Surveys and 3rd-Party Partner (CPX ready).
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-gray-400 inline-flex items-center gap-1 flex-wrap">
                Active Cohort: <strong className="text-white">{activeData.summary.activeUsersInRange}</strong> users
                {scope === 'platform' && platformData
                  ? (
                    <>
                      <span>· Avg Profile {platformData.summary.avgProfileCompletenessPct}%</span>
                      <InfoHint
                        label="Avg Profile Completeness"
                        text="Mean percentage of demographic research fields filled across users on this platform (boosted by onboarding & profile setup)."
                      />
                    </>
                  )
                  : globalData
                    ? ` · ${globalData.summary.activePlatforms}/${globalData.summary.totalPlatforms} platforms active`
                    : ''}
              </span>
            </div>

            {/* Proportion Bar */}
            {(() => {
              const intCh = activeData.surveys.bySource.internal;
              const cpxCh = activeData.surveys.bySource.thirdPartyCpx;
              const total = Math.max(0, intCh.attempts + cpxCh.attempts);
              const completed = intCh.completed + cpxCh.completed;
              const screenedOut = intCh.screenedOut + cpxCh.screenedOut;
              const failedQuality = intCh.failedQuality + cpxCh.failedQuality;
              const completionPct = total > 0 ? Math.round((completed / total) * 1000) / 10 : 0;
              const screenOutPct = total > 0 ? Math.round((screenedOut / total) * 1000) / 10 : 0;
              const wOk = total > 0 ? (completed / total) * 100 : 0;
              const wScr = total > 0 ? (screenedOut / total) * 100 : 0;
              const wFail = total > 0 ? (failedQuality / total) * 100 : 0;
              return (
                <div className="space-y-2">
                  <div className="h-2.5 w-full rounded-full bg-white/5 overflow-hidden flex">
                    {total > 0 ? (
                      <>
                        <div style={{ width: `${wOk}%` }} className="bg-[#00ff88] h-full" />
                        <div style={{ width: `${wScr}%` }} className="bg-amber-400 h-full" />
                        <div style={{ width: `${wFail}%` }} className="bg-red-400 h-full" />
                      </>
                    ) : (
                      <div className="w-full h-full bg-white/10" />
                    )}
                  </div>
                  <div className="flex flex-wrap gap-4 text-[0.7rem] font-mono tabular-nums text-gray-300">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#00ff88]" />
                      Successful: {completed} ({completionPct}%)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      Screened Out: {screenedOut} ({screenOutPct}%)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-red-400" />
                      Failed Quality: {failedQuality}
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* Channel Table */}
            <div className="overflow-x-auto border-t border-white/10 pt-3">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[0.65rem] uppercase tracking-wider text-gray-400 border-b border-white/10">
                    <th className="py-2 pr-3">Survey Channel</th>
                    <th className="py-2 px-2 text-right">Attempts</th>
                    <th className="py-2 px-2 text-right">Successful</th>
                    <th className="py-2 px-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        Screen Out
                        <InfoHint
                          label="Screen Out"
                          text="Respondent failed demographic or screener targeting criteria; may still earn partial screen-out P/XP."
                        />
                      </span>
                    </th>
                    <th className="py-2 px-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        Quality Fail
                        <InfoHint
                          label="Quality Fail"
                          text="Submission rejected for failing attention traps / QC heat threshold or triggering a partner reversal."
                        />
                      </span>
                    </th>
                    <th className="py-2 px-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        Success %
                        <InfoHint
                          label="Success Rate"
                          text="Percentage of total attempts resulting in a clean paid completion."
                        />
                      </span>
                    </th>
                    <th className="py-2 px-2 text-right">User Paid</th>
                    <th className="py-2 pl-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        Platform Rev
                        <InfoHint
                          label="Platform Revenue"
                          text="Gross platform share earned from 3rd-party partner payouts minus user rewards credited."
                        />
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                  {[
                    {
                      key: 'int',
                      label: 'Internal Surveys',
                      sub: 'Smart screeners & quality checks',
                      s: activeData.surveys.bySource.internal,
                    },
                    {
                      key: 'cpx',
                      label: '3rd-Party Partner (CPX)',
                      sub:
                        activeData.surveys.bySource.thirdPartyCpx.attempts > 0
                          ? 'Live S2S callback split'
                          : 'Integration wired · awaiting live traffic',
                      s: activeData.surveys.bySource.thirdPartyCpx,
                    },
                  ].map((ch) => (
                    <tr key={ch.key} className="hover:bg-white/[0.03]">
                      <td className="py-2.5 pr-3 font-sans">
                        <div className="font-semibold text-white">{ch.label}</div>
                        <div className="text-[0.65rem] text-gray-400">{ch.sub}</div>
                      </td>
                      <td className="py-2.5 px-2 text-right text-gray-200">{ch.s.attempts}</td>
                      <td className="py-2.5 px-2 text-right text-[#00ff88] font-semibold">{ch.s.completed}</td>
                      <td className="py-2.5 px-2 text-right text-amber-300">{ch.s.screenedOut}</td>
                      <td className="py-2.5 px-2 text-right text-red-300">{ch.s.failedQuality}</td>
                      <td className="py-2.5 px-2 text-right text-gray-300">{ch.s.completionRatePct}%</td>
                      <td className="py-2.5 px-2 text-right text-[#00d4ff]">{formatP(ch.s.userEarnedP, sym)}</td>
                      <td className="py-2.5 pl-2 text-right text-[#eb008b] font-semibold">
                        {formatP(ch.s.platformEarnedP ?? 0, sym)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Community Surveys Telemetry */}
          {activeData.communitySurveys && (
            <div className="glass-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                    <Users size={14} className="text-[#00d4ff]" /> Community Surveys Telemetry
                    <InfoHint
                      label="Community Surveys Telemetry"
                      text="Overview of member-hosted Community Surveys: total hosted vs Free/Boosted split, current moderation queue status, completions in range, and host Boost spend credited to the configured boost revenue pool."
                    />
                  </h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Member-created survey volume, moderation health, and boost economy metrics.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-black/40 border border-white/10 space-y-1">
                  <div className="flex items-center justify-between text-[0.65rem] uppercase tracking-wider text-gray-400 font-bold">
                    <span>Hosted Surveys</span>
                    <InfoHint
                      label="Hosted Surveys"
                      text="All-time member-created Community Surveys split between Free weekly quota slots and Paid Boosted slots."
                    />
                  </div>
                  <div className="text-xl font-black font-mono tabular-nums text-white">
                    {activeData.communitySurveys.hostedTotal.toLocaleString()}
                  </div>
                  <div className="text-[0.7rem] font-mono tabular-nums text-gray-400">
                    <span className="text-gray-200">{activeData.communitySurveys.hostedFree}</span> Free &middot;{' '}
                    <span className="text-[#b500ff] font-semibold">{activeData.communitySurveys.hostedBoosted}</span> Boosted
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-black/40 border border-white/10 space-y-1">
                  <div className="flex items-center justify-between text-[0.65rem] uppercase tracking-wider text-gray-400 font-bold">
                    <span>Moderation Health</span>
                    <InfoHint
                      label="Moderation Health"
                      text="Live Community Survey statuses: Active (live to members), Flagged (awaiting staff review), and Hidden/Removed by staff or auto-hide threshold."
                    />
                  </div>
                  <div className="text-xl font-black font-mono tabular-nums text-[#00ff88]">
                    {activeData.communitySurveys.activeCount.toLocaleString()}{' '}
                    <span className="text-xs font-bold text-gray-300">Active</span>
                  </div>
                  <div className="text-[0.7rem] font-mono tabular-nums text-gray-400">
                    <span className="text-amber-300">{activeData.communitySurveys.flaggedCount}</span> Flagged &middot;{' '}
                    <span className="text-red-300">{activeData.communitySurveys.hiddenOrRemovedCount}</span> Hidden/Removed
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-black/40 border border-white/10 space-y-1">
                  <div className="flex items-center justify-between text-[0.65rem] uppercase tracking-wider text-gray-400 font-bold">
                    <span>Completions (Range)</span>
                    <InfoHint
                      label="Member Completions"
                      text="Total Community Survey responses submitted within the selected timeframe."
                    />
                  </div>
                  <div className="text-xl font-black font-mono tabular-nums text-[#00d4ff]">
                    {activeData.communitySurveys.completionsInRange.toLocaleString()}
                  </div>
                  <div className="text-[0.7rem] text-gray-400">Submitted responses in window</div>
                </div>

                <div className="p-3.5 rounded-xl bg-black/40 border border-white/10 space-y-1">
                  <div className="flex items-center justify-between text-[0.65rem] uppercase tracking-wider text-gray-400 font-bold">
                    <span>Host Boost Spend (Range)</span>
                    <InfoHint
                      label="Host Boost Revenue"
                      text="Total P spent by hosts upgrading Community Surveys to Boosted visibility & higher caps during the selected timeframe."
                    />
                  </div>
                  <div className="text-xl font-black font-mono tabular-nums text-[#eb008b]">
                    {formatP(activeData.communitySurveys.boostSpendPInRange, sym)}
                  </div>
                  <div className="text-[0.7rem] text-gray-400">Paid P boost fees collected</div>
                </div>
              </div>
            </div>
          )}

          {/* Daily Trend Chart */}
          <div className="glass-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                  <TrendingUp size={14} className="text-[#00d4ff]" /> Daily Volume &amp; Revenue Trend
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Inspect daily survey attempts, screen-outs, active users, and platform revenue.
                </p>
              </div>
              {hoveredPoint ? (
                <div className="text-xs font-mono tabular-nums text-gray-200">
                  <strong className="text-white">{hoveredPoint.date}</strong> &middot;{' '}
                  <span className="text-[#00ff88]">{hoveredPoint.completed} ok</span> &middot;{' '}
                  <span className="text-amber-300">{hoveredPoint.screenedOut} screenout</span> &middot;{' '}
                  <span>{hoveredPoint.activeUsers} DAU</span> &middot;{' '}
                  <span className="text-[#eb008b]">Rev {formatP(hoveredPoint.platformEarnedP, sym)}</span>
                </div>
              ) : (
                <span className="text-[0.7rem] font-mono tabular-nums text-gray-400">
                  {chartMeta.series.length}-day window
                </span>
              )}
            </div>

            <div className="h-36 flex items-end gap-1 pt-2 border-b border-white/10 pb-1">
              {chartMeta.series.map((pt) => {
                const h =
                  pt.totalAttempts > 0
                    ? Math.max(14, Math.round((pt.totalAttempts / chartMeta.maxAttempts) * 100))
                    : pt.activeUsers > 0 || pt.userEarnedP > 0
                      ? 12
                      : 4;
                const selected = hoveredDay === pt.date;
                return (
                  <button
                    key={pt.date}
                    type="button"
                    onMouseEnter={() => setHoveredDay(pt.date)}
                    onFocus={() => setHoveredDay(pt.date)}
                    onClick={() => setHoveredDay(pt.date)}
                    aria-label={`${pt.date}: ${pt.totalAttempts} attempts, ${pt.completed} completed, ${pt.activeUsers} active users`}
                    className="flex-1 h-full flex flex-col justify-end items-center group focus:outline-none"
                  >
                    <div
                      style={{ height: `${h}%` }}
                      className={`w-full max-w-[16px] rounded-t transition-all ${
                        pt.totalAttempts === 0 && pt.activeUsers === 0
                          ? 'bg-white/10'
                          : pt.screenedOut > pt.completed
                            ? 'bg-amber-400/80 group-hover:bg-amber-300'
                            : 'bg-[#00d4ff]/80 group-hover:bg-[#00ff88]'
                      } ${selected ? 'ring-1 ring-white' : ''}`}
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

          {/* Scope-Specific Breakdown Table */}
          {scope === 'global' && globalData ? (
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                  Platform-by-Platform Breakdown
                </h3>
                <span className="text-xs text-gray-400">Select a platform row to inspect its detailed telemetry</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-[0.65rem] uppercase tracking-wider text-gray-400 border-b border-white/10">
                      <th className="py-2 pr-3">Platform</th>
                      <th className="py-2 px-2 text-right">Users</th>
                      <th className="py-2 px-2 text-right">Attempts</th>
                      <th className="py-2 px-2 text-right">Success</th>
                      <th className="py-2 px-2 text-right">Screen Out</th>
                      <th className="py-2 px-2 text-right">Rate</th>
                      <th className="py-2 px-2 text-right">User Paid</th>
                      <th className="py-2 px-2 text-right">Platform Rev</th>
                      <th className="py-2 pl-2 text-right">Reserve</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                    {globalData.platforms.map((row) => {
                      const hMeta = healthText(row.healthStatus);
                      return (
                        <tr
                          key={row.platformId}
                          onClick={() => {
                            onSelectPlatform?.(row.platformId);
                            setScope('platform');
                          }}
                          className="hover:bg-white/[0.04] cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 pr-3 font-sans">
                            <div className="font-semibold text-white">
                              {row.platformName}{' '}
                              <span className="text-xs font-mono text-[#00d4ff]">({row.platformId.toUpperCase()})</span>
                            </div>
                            <div className="text-[0.65rem] text-gray-400">
                              {row.activeUsersInRange} active in range
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right text-gray-200">{row.totalUsers}</td>
                          <td className="py-2.5 px-2 text-right text-gray-200">{row.totalAttempts}</td>
                          <td className="py-2.5 px-2 text-right text-[#00ff88] font-semibold">{row.completed}</td>
                          <td className="py-2.5 px-2 text-right text-amber-300">{row.screenedOut}</td>
                          <td className="py-2.5 px-2 text-right text-gray-300">{row.completionRatePct}%</td>
                          <td className="py-2.5 px-2 text-right text-[#00d4ff]">
                            {formatP(row.userEarnedP, row.currencySymbol)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-[#eb008b] font-semibold">
                            {formatP(row.platformEarnedP, row.currencySymbol)}
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <div className="text-white">{formatP(row.availableBalanceP, row.currencySymbol)}</div>
                            <div className={`text-[0.65rem] font-sans ${hMeta.className}`}>{hMeta.label}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : platformData ? (
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                  Per-Survey Performance ({platformData.topSurveys.length})
                </h3>
                <span className="text-xs text-gray-400">Internal &amp; Simulated Catalog surveys</span>
              </div>
              {platformData.topSurveys.length === 0 ? (
                <p className="text-xs text-gray-400 py-6 text-center">
                  No survey definitions found on {platformData.platformId.toUpperCase()} yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-[0.65rem] uppercase tracking-wider text-gray-400 border-b border-white/10">
                        <th className="py-2 pr-3">Survey</th>
                        <th className="py-2 px-2 text-right">Attempts</th>
                        <th className="py-2 px-2 text-right">Success</th>
                        <th className="py-2 px-2 text-right">Screen Out</th>
                        <th className="py-2 px-2 text-right">Fail</th>
                        <th className="py-2 px-2 text-right">Rate</th>
                        <th className="py-2 px-2 text-right">Avg Quality</th>
                        <th className="py-2 pl-2 text-right">Paid</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                      {platformData.topSurveys.map((srv) => (
                        <tr key={`${srv.source}-${srv.id}`} className="hover:bg-white/[0.03]">
                          <td className="py-2.5 pr-3 font-sans">
                            <div className="font-semibold text-white">{srv.title}</div>
                            <div className="text-[0.65rem] text-gray-400">
                              {srv.source === 'internal' ? `Internal (${srv.scope ?? 'platform'})` : 'Simulated Catalog'}
                              {' · '}
                              <span className={srv.isActive ? 'text-[#00ff88]' : 'text-gray-500'}>
                                {srv.isActive ? 'Active' : 'Paused'}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right text-gray-200">{srv.attempts}</td>
                          <td className="py-2.5 px-2 text-right text-[#00ff88] font-semibold">{srv.completed}</td>
                          <td className="py-2.5 px-2 text-right text-amber-300">{srv.screenedOut}</td>
                          <td className="py-2.5 px-2 text-right text-red-300">{srv.failedQuality}</td>
                          <td className="py-2.5 px-2 text-right text-gray-300">{srv.completionRatePct}%</td>
                          <td className="py-2.5 px-2 text-right text-gray-300">
                            {srv.avgQualityScore !== null ? `${srv.avgQualityScore}%` : '—'}
                          </td>
                          <td className="py-2.5 pl-2 text-right text-[#00d4ff] font-semibold">
                            {formatP(srv.userPaidP, sym)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}

          {/* Challenge Arena & Tile-Clearing Blitz Analytics */}
          <div className="glass-card rounded-2xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                  <Swords size={14} className="text-[#b500ff]" /> Arena &amp; Tile-Clearing Blitz Analytics
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Entry volume, rake &amp; subsidy economics, format splits, Tile-Clearing Blitz balance, and replay integrity.
                </p>
              </div>
              <span className="text-[0.65rem] font-mono uppercase text-gray-400">
                {activeData.arena.status === 'active' ? 'Live Telemetry' : 'Ready · Pending Launch'}
              </span>
            </div>

            {activeData.arena.matchesPlayed > 0 ? (
              (() => {
                const a = activeData.arena;
                const settled = a.settledMatches ?? 0;
                const refunded = a.entriesRefunded ?? 0;
                const uniquePlayers = a.uniquePlayers ?? 0;
                const totalXp = a.totalXpWon ?? 0;
                const rakeP = a.rakeCollectedP ?? 0;
                const subsidyP = a.subsidyUsedP ?? 0;
                const netMarginP = a.netMarginP ?? 0;
                const avgFill = a.avgFillRatePct ?? 0;
                const refundRate = a.refundRatePct ?? 0;
                const winRate = a.winRatePct ?? 0;
                const heldReplays = a.heldReplaysCount ?? 0;
                const flaggedReplays = a.flaggedReplayCount ?? 0;
                const flaggedRate = a.flaggedReplayRatePct ?? 0;
                const scoreMismatches = a.scoreMismatchCount ?? 0;
                const byFormat = a.byFormat ?? [];
                const tb = a.tileBlitz;

                return (
                  <div className="space-y-5 pt-3 border-t border-white/10">
                    {/* Economy & Room KPIs */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
                      <div className="space-y-0.5">
                        <span className="text-[0.65rem] text-gray-400 uppercase block font-sans">Entries &amp; Players</span>
                        <strong className="text-white text-base block">
                          {a.matchesPlayed.toLocaleString()}
                          <span className="text-xs font-normal text-gray-400 ml-1.5">/ {settled} settled</span>
                        </strong>
                        <span className="text-[0.65rem] text-gray-400 block">
                          {uniquePlayers} players &middot; {winRate}% win rate
                        </span>
                      </div>

                      <div className="space-y-0.5">
                        <span className="text-[0.65rem] text-gray-400 uppercase font-sans flex items-center gap-1">
                          Entry Fees vs Prizes
                          <InfoHint
                            label="Entry Fees vs Prizes"
                            text="Total P wagered into Arena rooms (cyan) compared against total P prizes awarded to winners (green), excluding XP bonuses."
                          />
                        </span>
                        <strong className="text-[#00d4ff] text-base block">
                          {formatP(a.totalWageredP, sym)}
                          <span className="text-xs font-normal text-gray-400 mx-1">/</span>
                          <span className="text-[#00ff88]">{formatP(a.totalPayoutP, sym)}</span>
                        </strong>
                        <span className="text-[0.65rem] text-[#eb008b] block">
                          +{totalXp.toLocaleString()} XP distributed
                        </span>
                      </div>

                      <div className="space-y-0.5">
                        <span className="text-[0.65rem] text-gray-400 uppercase font-sans flex items-center gap-1">
                          Arena Margin
                          <InfoHint
                            label="Arena Net Margin"
                            text="Rake collected minus any platform Arena Pot subsidies paid out on under-filled or guaranteed prize rooms. Negative means platform subsidized prizes."
                          />
                        </span>
                        <strong className={`text-base block ${netMarginP >= 0 ? 'text-[#00ff88]' : 'text-red-400'}`}>
                          {formatP(netMarginP, sym)}
                        </strong>
                        <span className="text-[0.65rem] text-gray-400 block">
                          Rake {formatP(rakeP, sym)} &middot; Subsidy {formatP(subsidyP, sym)}
                        </span>
                      </div>

                      <div className="space-y-0.5">
                        <span className="text-[0.65rem] text-gray-400 uppercase font-sans flex items-center gap-1">
                          Rooms &amp; Refunds
                          <InfoHint
                            label="Fill Rate & Refunds"
                            text="Average percentage of Arena room slots filled before launch, plus entries refunded when rooms expired unfilled or matches were voided."
                          />
                        </span>
                        <strong className="text-white text-base block">
                          {avgFill}% <span className="text-xs font-normal text-gray-400">fill rate</span>
                        </strong>
                        <span className="text-[0.65rem] text-amber-300 block">
                          {refunded} refunded ({refundRate}%)
                        </span>
                      </div>
                    </div>

                    {/* Fair Play & Anti-Cheat Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-black/30 border border-white/10 px-3.5 py-2.5 text-xs font-mono tabular-nums">
                      <span className="font-sans font-bold uppercase tracking-wider text-[0.65rem] text-gray-300 flex items-center gap-1.5">
                        <ShieldAlert size={13} className={flaggedReplays > 0 || scoreMismatches > 0 ? 'text-amber-300' : 'text-[#00ff88]'} />
                        Fair Play &amp; Replays
                        <InfoHint
                          label="Replay Integrity Signals"
                          text="Flagged = replay failed timing/input anomaly checks; Mismatches = client score differed from deterministic server re-simulation; Held Review = room prize payout paused pending moderator review."
                        />
                      </span>
                      <div className="flex flex-wrap items-center gap-4 text-[0.7rem]">
                        <span className={flaggedReplays > 0 ? 'text-amber-300' : 'text-gray-300'}>
                          Flagged: <strong>{flaggedReplays}</strong> ({flaggedRate}%)
                        </span>
                        <span className={scoreMismatches > 0 ? 'text-red-300' : 'text-gray-300'}>
                          Mismatches: <strong>{scoreMismatches}</strong>
                        </span>
                        <span className={heldReplays > 0 ? 'text-[#00d4ff]' : 'text-gray-300'}>
                          Held Review: <strong>{heldReplays}</strong>
                        </span>
                      </div>
                    </div>

                    {/* Daily Arena Trend */}
                    {arenaChartMeta.series.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[0.7rem] font-bold uppercase tracking-wider text-gray-300">
                            Daily Arena Entries &amp; Prizes
                          </span>
                          {hoveredArenaPoint ? (
                            <span className="text-[0.7rem] font-mono tabular-nums text-gray-200">
                              <strong className="text-white">{hoveredArenaPoint.date}</strong> &middot;{' '}
                              <span className="text-[#b500ff]">{hoveredArenaPoint.entries} entries</span> &middot;{' '}
                              <span className="text-[#00ff88]">Prizes {formatP(hoveredArenaPoint.wonP, sym)}</span> &middot;{' '}
                              <span className="text-[#eb008b]">+{hoveredArenaPoint.xpWon} XP</span> &middot;{' '}
                              <span className="text-[#00d4ff]">Rake {formatP(hoveredArenaPoint.rakeP, sym)}</span>
                            </span>
                          ) : (
                            <span className="text-[0.65rem] font-mono tabular-nums text-gray-500">
                              {arenaChartMeta.series.length}-day window
                            </span>
                          )}
                        </div>
                        <div className="h-28 flex items-end gap-1 pt-1 border-b border-white/10 pb-1">
                          {arenaChartMeta.series.map((pt) => {
                            const h =
                              pt.entries > 0
                                ? Math.max(14, Math.round((pt.entries / arenaChartMeta.maxEntries) * 100))
                                : pt.wonP > 0
                                  ? Math.max(10, Math.round((pt.wonP / arenaChartMeta.maxWon) * 65))
                                  : 4;
                            const selected = hoveredArenaDay === pt.date;
                            return (
                              <button
                                key={pt.date}
                                type="button"
                                onMouseEnter={() => setHoveredArenaDay(pt.date)}
                                onFocus={() => setHoveredArenaDay(pt.date)}
                                onClick={() => setHoveredArenaDay(pt.date)}
                                aria-label={`${pt.date}: ${pt.entries} arena entries, ${formatP(pt.wonP, sym)} prizes`}
                                className="flex-1 h-full flex flex-col justify-end items-center group focus:outline-none"
                              >
                                <div
                                  style={{ height: `${h}%` }}
                                  className={`w-full max-w-[16px] rounded-t transition-all ${
                                    pt.entries === 0 && pt.wonP === 0
                                      ? 'bg-white/10'
                                      : 'bg-[#b500ff]/80 group-hover:bg-[#eb008b]'
                                  } ${selected ? 'ring-1 ring-white' : ''}`}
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
                    )}

                    {/* Mode Format Breakdown */}
                    {byFormat.length > 0 && (
                      <div className="overflow-x-auto border-t border-white/10 pt-3">
                        <h4 className="text-[0.7rem] font-bold uppercase tracking-wider text-gray-300 mb-2">
                          Mode Format Breakdown
                        </h4>
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="text-[0.65rem] uppercase tracking-wider text-gray-400 border-b border-white/10">
                              <th className="py-2 pr-3">Format</th>
                              <th className="py-2 px-2 text-right">Entries</th>
                              <th className="py-2 px-2 text-right">Settled</th>
                              <th className="py-2 px-2 text-right">Win %</th>
                              <th className="py-2 px-2 text-right">Fees</th>
                              <th className="py-2 px-2 text-right">Prizes</th>
                              <th className="py-2 px-2 text-right">XP</th>
                              <th className="py-2 pl-2 text-right">Avg Score</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                            {byFormat.map((row) => (
                              <tr key={row.format} className="hover:bg-white/[0.03]">
                                <td className="py-2 pr-3 font-sans font-semibold text-white">{row.label}</td>
                                <td className="py-2 px-2 text-right text-gray-200">{row.entries}</td>
                                <td className="py-2 px-2 text-right text-gray-300">{row.settled}</td>
                                <td className="py-2 px-2 text-right text-[#00d4ff]">{row.winRatePct}%</td>
                                <td className="py-2 px-2 text-right text-gray-200">{formatP(row.totalEntryFeesP, sym)}</td>
                                <td className="py-2 px-2 text-right text-[#00ff88] font-semibold">
                                  {formatP(row.totalPrizesP, sym)}
                                </td>
                                <td className="py-2 px-2 text-right text-[#eb008b]">
                                  {row.totalXpWon.toLocaleString()}
                                </td>
                                <td className="py-2 pl-2 text-right text-gray-200">
                                  {row.avgScore !== null ? row.avgScore.toLocaleString() : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Tile-Clearing Blitz Balance & Performance */}
                    {tb && tb.runsAnalyzed > 0 && (
                      <div className="border-t border-white/10 pt-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-[0.7rem] font-bold uppercase tracking-wider text-[#00d4ff]">
                            Tile-Clearing Blitz Balance &amp; Performance
                          </h4>
                          <span className="text-[0.65rem] font-mono tabular-nums text-gray-400">
                            {tb.runsAnalyzed} verified runs &middot; {tb.completedRuns} completed &middot;{' '}
                            {tb.earlyExits} early exits &middot; {tb.expiredRuns} expired
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                          <div className="rounded-xl bg-black/30 border border-white/10 p-3">
                            <span className="text-[0.6rem] uppercase font-sans text-gray-400 flex items-center gap-1">
                              Scores (Avg / Med)
                              <InfoHint
                                label="Score Distribution"
                                text="Mean and 50th-percentile scores across verified runs. P90 shows the top 10% threshold score."
                              />
                            </span>
                            <strong className="text-white text-sm">
                              {tb.avgScore.toLocaleString()} / {tb.medianScore.toLocaleString()}
                            </strong>
                            <span className="text-[0.6rem] text-[#00d4ff] block">
                              P90 {tb.p90Score.toLocaleString()} &middot; Best {tb.bestScore.toLocaleString()}
                            </span>
                          </div>
                          <div className="rounded-xl bg-black/30 border border-white/10 p-3">
                            <span className="text-[0.6rem] uppercase font-sans text-gray-400 flex items-center gap-1">
                              Multipliers &amp; Chain
                              <InfoHint
                                label="Multipliers & Max Chain"
                                text="Average and peak combo multiplier reached before misclicking or stalling; Max Chain is consecutive clean clears."
                              />
                            </span>
                            <strong className="text-[#eb008b] text-sm">
                              {tb.avgMultiplier.toFixed(2)}x avg
                            </strong>
                            <span className="text-[0.6rem] text-gray-400 block">
                              Peak {tb.bestMultiplier.toFixed(2)}x &middot; Max chain {tb.maxChain}
                            </span>
                          </div>
                          <div className="rounded-xl bg-black/30 border border-white/10 p-3">
                            <span className="text-[0.6rem] uppercase font-sans text-gray-400 flex items-center gap-1">
                              Move Accuracy
                              <InfoHint
                                label="Move Accuracy & Reshuffles"
                                text="Percentage of tile taps/swipes resulting in valid clears; Reshuffles counts automatic board resets when no valid moves remained."
                              />
                            </span>
                            <strong className="text-[#00ff88] text-sm">{tb.moveAccuracyPct}%</strong>
                            <span className="text-[0.6rem] text-gray-400 block">
                              Avg {tb.avgClearedTiles} tiles &middot; {tb.avgReshuffles} reshuffles
                            </span>
                          </div>
                          <div className="rounded-xl bg-black/30 border border-white/10 p-3">
                            <span className="text-[0.6rem] uppercase font-sans text-gray-400 block">Avg Run Duration</span>
                            <strong className="text-white text-sm">{tb.avgElapsedSec}s</strong>
                            <span className="text-[0.6rem] text-gray-400 block">
                              {tb.totalClearedTiles.toLocaleString()} tiles total
                            </span>
                          </div>
                        </div>

                        {tb.byControlMode.length > 0 && (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="text-[0.6rem] uppercase tracking-wider text-gray-400 border-b border-white/10">
                                  <th className="py-1.5 pr-3">
                                    <span className="inline-flex items-center gap-1">
                                      Control Mode
                                      <InfoHint
                                        label="Control Modes"
                                        text="Breaks down score balance between Click/Tap vs Keyboard/Swipe input modes to spot input fairness gaps."
                                      />
                                    </span>
                                  </th>
                                  <th className="py-1.5 px-2 text-right">Runs</th>
                                  <th className="py-1.5 px-2 text-right">Avg Score</th>
                                  <th className="py-1.5 px-2 text-right">Best Score</th>
                                  <th className="py-1.5 px-2 text-right">Avg Mult</th>
                                  <th className="py-1.5 pl-2 text-right">Accuracy</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                                {tb.byControlMode.map((cm) => (
                                  <tr key={cm.mode} className="hover:bg-white/[0.03]">
                                    <td className="py-1.5 pr-3 font-sans font-semibold text-white uppercase">
                                      {cm.mode}
                                    </td>
                                    <td className="py-1.5 px-2 text-right text-gray-200">{cm.runs}</td>
                                    <td className="py-1.5 px-2 text-right text-[#00d4ff]">
                                      {cm.avgScore.toLocaleString()}
                                    </td>
                                    <td className="py-1.5 px-2 text-right text-white">
                                      {cm.bestScore.toLocaleString()}
                                    </td>
                                    <td className="py-1.5 px-2 text-right text-[#eb008b]">
                                      {cm.avgMultiplier.toFixed(2)}x
                                    </td>
                                    <td className="py-1.5 pl-2 text-right text-[#00ff88]">
                                      {cm.moveAccuracyPct}%
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              <p className="text-xs text-gray-400 pt-1">
                Match volume, entry fees, XP distributions, room fill rates, Tile-Clearing Blitz balance metrics, and replay integrity flags will appear here automatically once Arena matches are played.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
