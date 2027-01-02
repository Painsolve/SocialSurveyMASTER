import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Gift, Sparkles, Target, Zap } from 'lucide-react';
import { dataService } from '../services/dataService';
import type { DisplaySettings, UserGroupDropsSummary } from '../types';
import DisplayWrapper from './DisplayWrapper';

interface GroupDropsCardProps {
  displaySettings?: DisplaySettings;
  compact?: boolean;
}

function formatRemaining(targetIso: string | null, nowMs: number): string {
  if (!targetIso) return '';
  const diffMs = new Date(targetIso).getTime() - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Ending soon';
  const totalSec = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remH = hours % 24;
    return `${days}d ${remH}h ${mins}m`;
  }
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}

export default function GroupDropsCard({ displaySettings, compact = false }: GroupDropsCardProps) {
  const gate = displaySettings?.['feature.group_drops'];
  const isGateHidden = gate?.type === 'hidden';
  const isGateDisabled = gate?.type === 'disabled';

  const [summary, setSummary] = useState<UserGroupDropsSummary | null>(null);
  const [loading, setLoading] = useState(!isGateHidden && !isGateDisabled);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (isGateHidden || isGateDisabled) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    dataService
      .getGroupDrops()
      .then((res) => {
        if (!cancelled) setSummary(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isGateHidden, isGateDisabled]);

  const activeTargetIso = summary?.boostEndsAt ?? summary?.cooldownUntil ?? null;
  useEffect(() => {
    if (!activeTargetIso) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeTargetIso]);

  if (isGateHidden) return null;
  if (!loading && (!summary || !summary.enabled || (!summary.activeCycle && !summary.cooldownUntil))) {
    return null;
  }

  const cycle = summary?.activeCycle ?? null;
  const isBoostLive = cycle?.status === 'boost_live';
  const inCooldown = !cycle && Boolean(summary?.cooldownUntil);

  return (
    <DisplayWrapper settings={gate}>
      <div
        className={`rounded-2xl border ${
          isBoostLive
            ? 'bg-gradient-to-br from-[#072119]/90 via-[#0b1322]/90 to-[#140a24]/90 border-[#00ff88]/40'
            : 'glass-card-purple border-[#00d4ff]/25'
        } ${compact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'}`}
      >
        {loading || !summary ? (
          <div className="h-20 rounded-xl bg-white/5 animate-pulse" />
        ) : inCooldown ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#b500ff]/15 border border-[#b500ff]/35 flex items-center justify-center shrink-0">
                <Clock size={18} className="text-[#e29dff]" />
              </div>
              <div className="min-w-0">
                <span className="text-[0.62rem] font-extrabold uppercase tracking-wider text-[#e29dff] block">
                  Community Goal Cooldown
                </span>
                <p className="text-sm font-bold text-white">Next Group Drop Cycle Starting Soon</p>
              </div>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs font-extrabold tabular-nums text-[#00d4ff]">
              Starts in {formatRemaining(summary.cooldownUntil, nowMs)}
            </div>
          </div>
        ) : cycle ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                    isBoostLive
                      ? 'bg-[#00ff88]/15 border-[#00ff88]/40 text-[#00ff88]'
                      : 'bg-[#00d4ff]/15 border-[#00d4ff]/35 text-[#00d4ff]'
                  }`}
                >
                  {isBoostLive ? <Zap size={18} /> : <Target size={18} />}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-[0.62rem] font-extrabold uppercase tracking-wider ${
                        isBoostLive ? 'text-[#00ff88]' : 'text-[#00d4ff]'
                      }`}
                    >
                      Group Drop · Cycle #{cycle.cycleNumber}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[0.58rem] font-bold uppercase text-gray-300">
                      {cycle.eligibleMode === 'contributors_only' ? 'Contributors Only' : 'All Eligible'}
                    </span>
                  </div>
                  <h3 className="text-sm sm:text-base font-extrabold text-white mt-0.5">
                    {isBoostLive
                      ? `+${cycle.boostPct}% Community Boost is Live!`
                      : `Complete ${cycle.targetCleanSurveys.toLocaleString()} Clean Surveys Together`}
                  </h3>
                  <p className="text-xs text-gray-300 mt-0.5">
                    {isBoostLive
                      ? summary.pausedBelowFloor
                        ? 'Booster payouts are temporarily paused while the booster pool replenishes.'
                        : summary.boostActiveForUser
                          ? `Your surveys are earning an extra +${summary.boostPctForUser}% bonus until the timer ends.`
                          : 'Community goal unlocked! Contribute at least once during the next active cycle to qualify.'
                      : `Reach 100% together to unlock a +${cycle.boostPct}% survey payout boost for ${cycle.boostDurationHours}h.`}
                  </p>
                </div>
              </div>

              {isBoostLive && summary.boostEndsAt ? (
                <div className="px-3 py-1.5 rounded-xl bg-black/45 border border-[#00ff88]/35 text-xs font-extrabold tabular-nums text-[#00ff88] whitespace-nowrap">
                  Ends in {formatRemaining(summary.boostEndsAt, nowMs)}
                </div>
              ) : (
                <div className="text-right shrink-0">
                  <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Progress</span>
                  <span className="text-sm sm:text-base font-extrabold tabular-nums text-white">
                    {cycle.currentCleanSurveys.toLocaleString()} / {cycle.targetCleanSurveys.toLocaleString()}
                  </span>
                </div>
              )}
            </div>

            {!isBoostLive && (
              <div className="space-y-1.5">
                <div className="w-full h-2.5 rounded-full bg-black/50 border border-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#00d4ff] via-[#b500ff] to-[#eb008b] transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(0, cycle.progressPct))}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[0.68rem] text-gray-300">
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    {summary.userContributionsInCycle >= cycle.minUserContributions ? (
                      <>
                        <CheckCircle2 size={13} className="text-[#00ff88] shrink-0" />
                        <span className="text-[#00ff88] font-semibold">
                          Qualified ({summary.userContributionsInCycle} clean{' '}
                          {summary.userContributionsInCycle === 1 ? 'survey' : 'surveys'})
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} className="text-[#00d4ff] shrink-0" />
                        <span>
                          Your clean surveys: {summary.userContributionsInCycle} / {cycle.minUserContributions} to
                          qualify
                        </span>
                      </>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1 font-bold tabular-nums text-[#00d4ff]">
                    <Gift size={12} />
                    {cycle.progressPct}% · Reward +{cycle.boostPct}% ({cycle.boostDurationHours}h)
                  </span>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </DisplayWrapper>
  );
}
