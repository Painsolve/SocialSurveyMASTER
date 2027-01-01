import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Clock,
  Gift,
  Package,
  RefreshCw,
  Shield,
  Sparkles,
  Ticket,
  X,
  Zap,
} from 'lucide-react';
import { ApiError, dataService } from '../services/dataService';
import type {
  DropGrant,
  DropRarity,
  DropRollResult,
  UserDropsSummary,
  UserInventoryItem,
  UserProfile,
} from '../types';
import DisplayWrapper from './DisplayWrapper';

interface MysteryDropsPanelProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onNotify: (message: string, type?: 'success' | 'info' | 'error') => void;
  refreshTick?: number;
}

const RARITY_STYLES: Record<DropRarity, { border: string; bg: string; text: string; badge: string }> = {
  common: {
    border: 'border-white/15',
    bg: 'bg-white/[0.04]',
    text: 'text-gray-200',
    badge: 'bg-white/10 text-gray-200 border-white/15',
  },
  uncommon: {
    border: 'border-[#00ff88]/40',
    bg: 'bg-[#00ff88]/10',
    text: 'text-[#00ff88]',
    badge: 'bg-[#00ff88]/15 text-[#00ff88] border-[#00ff88]/35',
  },
  rare: {
    border: 'border-[#00d4ff]/45',
    bg: 'bg-[#00d4ff]/10',
    text: 'text-[#00d4ff]',
    badge: 'bg-[#00d4ff]/15 text-[#00d4ff] border-[#00d4ff]/40',
  },
  epic: {
    border: 'border-[#eb008b]/60',
    bg: 'bg-gradient-to-br from-[#eb008b]/20 to-[#b500ff]/15',
    text: 'text-[#ff7bc6]',
    badge: 'bg-[#eb008b]/25 text-[#ff85cb] border-[#eb008b]/50',
  },
};

function formatSourceLabel(sourceType: DropGrant['sourceType']): string {
  switch (sourceType) {
    case 'level_reward':
      return 'Level Reward';
    case 'admin_grant':
      return 'Bonus Gift';
    case 'perk_claim':
      return 'Perk Reward';
    case 'arena_win':
      return 'Arena Win';
    case 'leaderboard_podium':
      return 'Podium Prize';
    case 'group_drop':
      return 'Group Drop';
    case 'friend_vault':
      return 'Friend Vault';
    default:
      return 'Mystery Chest';
  }
}

function formatRollSummary(roll: DropRollResult): string {
  switch (roll.rewardType) {
    case 'bonus_p':
      return `+P${roll.awardedValue.toLocaleString()}`;
    case 'bonus_xp':
      return `+${roll.awardedValue.toLocaleString()} XP`;
    case 'boost_24h':
      return `+${roll.awardedValue}% Boost (${roll.durationHours ?? 24}h)`;
    case 'streak_shield':
      return `${roll.awardedValue}x Streak Shield`;
    case 'arena_ticket':
      return `P${roll.awardedValue.toLocaleString()} Arena Ticket`;
    case 'fee_free_payout_voucher':
      return `${roll.awardedValue}x Fee-Free Voucher`;
    default:
      return roll.label;
  }
}

function formatTimeRemaining(expiresAt: string | null): string {
  if (!expiresAt) return '';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Ending soon';
  const totalMins = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours > 0) return `${hours}h ${mins}m left`;
  return `${mins}m left`;
}

function getInventoryIcon(itemType: UserInventoryItem['itemType']) {
  switch (itemType) {
    case 'boost_24h':
      return <Zap size={16} className="text-[#00ff88]" />;
    case 'streak_shield':
      return <Shield size={16} className="text-[#00d4ff]" />;
    case 'arena_ticket':
      return <Ticket size={16} className="text-[#b500ff]" />;
    case 'fee_free_payout_voucher':
      return <Sparkles size={16} className="text-[#eb008b]" />;
    default:
      return <Package size={16} className="text-gray-300" />;
  }
}

export default function MysteryDropsPanel({
  user,
  onUserUpdated,
  onNotify,
  refreshTick = 0,
}: MysteryDropsPanelProps) {
  const prefersReducedMotion = useReducedMotion();
  const [summary, setSummary] = useState<UserDropsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<DropRollResult | null>(null);
  const [nowTick, setNowTick] = useState(0);

  const loadDrops = async () => {
    try {
      const data = await dataService.getDrops();
      setSummary(data);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      onNotify(err instanceof Error ? err.message : 'Could not load Mystery Chests.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDrops();
  }, [user.id, user.level, refreshTick]);

  useEffect(() => {
    if (!summary?.activeBoostItem?.expiresAt) return;
    const timer = window.setInterval(() => setNowTick((t) => t + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [summary?.activeBoostItem?.expiresAt]);

  if (user.displaySettings?.['feature.drops']?.type === 'hidden') {
    return null;
  }

  const handleOpenChest = async (grantId: string) => {
    if (openingId) return;
    setOpeningId(grantId);
    try {
      const res = await dataService.openDrop(grantId);
      setSummary(res.summary);
      if (res.user) onUserUpdated(res.user);
      setRevealed(res.rollResult);
      onNotify(`Chest opened: ${res.rollResult.label}!`, 'success');
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      onNotify(err instanceof Error ? err.message : 'Could not open Mystery Chest.', 'error');
      void loadDrops();
    } finally {
      setOpeningId(null);
    }
  };

  const handleActivateBoost = async (itemId: string) => {
    if (activatingId) return;
    setActivatingId(itemId);
    try {
      const res = await dataService.activateDropBoost(itemId);
      setSummary(res.summary);
      if (res.user) onUserUpdated(res.user);
      onNotify(`${res.item.label} activated!`, 'success');
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      onNotify(err instanceof Error ? err.message : 'Could not activate boost.', 'error');
    } finally {
      setActivatingId(null);
    }
  };

  const dailyLimitReached = summary ? summary.dailyOpened >= summary.dailyCap : false;
  const weeklyLimitReached = summary ? summary.weeklyOpened >= summary.weeklyCap : false;
  const canOpenChests = Boolean(
    summary && summary.enabled && !summary.pausedBelowFloor && !dailyLimitReached && !weeklyLimitReached
  );

  // Exclude the currently active boost from the stashed list so it doesn't show twice
  const storedInventory = (summary?.inventory ?? []).filter(
    (item) => item.status === 'active' && item.id !== summary?.activeBoostItem?.id
  );

  return (
    <DisplayWrapper settings={user.displaySettings?.['feature.drops']}>
      <section className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-6 space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
              <Gift size={18} className="text-[#eb008b]" />
              Mystery Chests &amp; Items
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">
              Open earned reward chests and activate timed boosts from your inventory.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {summary && (
              <>
                <span className="text-[0.65rem] font-extrabold uppercase tabular-nums px-2.5 py-1 rounded-full bg-black/45 border border-white/10 text-gray-300">
                  {summary.dailyOpened}/{summary.dailyCap} Today
                </span>
                <span className="text-[0.65rem] font-extrabold uppercase tabular-nums px-2.5 py-1 rounded-full bg-black/45 border border-white/10 text-gray-300">
                  {summary.weeklyOpened}/{summary.weeklyCap} Wk
                </span>
              </>
            )}
            <button
              type="button"
              onClick={() => void loadDrops()}
              aria-label="Refresh Mystery Chests"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[#00d4ff] transition-colors"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Polite pause banner when pool is below safety floor */}
        {summary?.pausedBelowFloor && (
          <div className="rounded-xl p-3 sm:p-3.5 bg-amber-500/15 border border-amber-400/40 text-amber-100 text-xs flex items-start gap-2.5">
            <Clock size={16} className="shrink-0 mt-0.5 text-amber-300" />
            <div>
              <p className="font-bold">Rewards are temporarily refreshing — please try again soon.</p>
              <p className="text-amber-200/80 mt-0.5">
                All of your sealed Mystery Chests are completely safe and waiting for you.
              </p>
            </div>
          </div>
        )}

        {summary && !summary.enabled && !summary.pausedBelowFloor && (
          <div className="rounded-xl p-3 bg-white/5 border border-white/10 text-gray-300 text-xs">
            Mystery Chest openings are currently paused. Any sealed chests remain saved in your profile.
          </div>
        )}

        {/* Active Boost Banner */}
        {summary?.activeBoostItem && (
          <div
            data-tick={nowTick}
            className="rounded-xl p-3.5 bg-[#00ff88]/10 border border-[#00ff88]/40 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#00ff88]/20 border border-[#00ff88]/40 flex items-center justify-center shrink-0">
                <Zap size={18} className="text-[#00ff88]" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#00ff88]">
                  Active Survey Boost
                </p>
                <p className="text-sm font-bold text-white truncate">
                  +{summary.activeBoostItem.valueNum}% ({summary.activeBoostItem.label})
                </p>
              </div>
            </div>
            <span className="text-xs font-extrabold tabular-nums text-[#00ff88] bg-black/40 border border-[#00ff88]/30 px-3 py-1 rounded-lg">
              {formatTimeRemaining(summary.activeBoostItem.expiresAt)}
            </span>
          </div>
        )}

        {/* Reward Reveal Banner */}
        <AnimatePresence>
          {revealed && (
            <motion.div
              key={`${revealed.entryKey}-${revealed.rolledAt}`}
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: -6 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.25 }}
              className={`rounded-2xl border p-4 flex items-center justify-between gap-3 ${RARITY_STYLES[revealed.rarity].border} ${RARITY_STYLES[revealed.rarity].bg}`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <Sparkles size={22} className={RARITY_STYLES[revealed.rarity].text} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-[0.6rem] font-extrabold uppercase px-2 py-0.5 rounded-full border ${RARITY_STYLES[revealed.rarity].badge}`}
                    >
                      {revealed.rarity}
                    </span>
                    <span className="text-[0.65rem] uppercase font-bold text-gray-300">Chest Unlocked!</span>
                  </div>
                  <p className="text-base sm:text-lg font-extrabold text-white mt-0.5 truncate">
                    {revealed.label}{' '}
                    <span className={`tabular-nums ${RARITY_STYLES[revealed.rarity].text}`}>
                      ({formatRollSummary(revealed)})
                    </span>
                  </p>
                  {revealed.fallbackUsed && (
                    <p className="text-[0.65rem] text-amber-200/90 mt-0.5">
                      Alternative bonus reward awarded while pools refreshed.
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRevealed(null)}
                aria-label="Dismiss reward banner"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-black/30 hover:bg-black/50 text-gray-300 transition-colors shrink-0"
              >
                <X size={15} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Sealed Chests */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-28 rounded-xl bg-white/5 animate-pulse border border-white/10" />
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-gray-200">
                  Sealed Chests ({summary?.sealedChests.length ?? 0})
                </h4>
                {(dailyLimitReached || weeklyLimitReached) && (summary?.sealedChests.length ?? 0) > 0 && (
                  <span className="text-[0.65rem] text-amber-300 font-semibold">
                    {dailyLimitReached ? 'Daily open limit reached — try tomorrow' : 'Weekly open limit reached'}
                  </span>
                )}
              </div>

              {(summary?.sealedChests.length ?? 0) === 0 ? (
                <div className="bg-black/35 border border-white/10 rounded-xl p-4 text-xs text-gray-400 text-center">
                  No sealed chests right now. Level up on your Milestone Pass to earn Mystery Chests!
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {summary?.sealedChests.map((chest) => {
                    const isOpening = openingId === chest.id;
                    return (
                      <div
                        key={chest.id}
                        className="bg-black/45 border border-[#eb008b]/35 rounded-xl p-3.5 flex flex-col justify-between gap-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[0.6rem] font-extrabold uppercase tracking-wider text-[#00d4ff] block">
                              {formatSourceLabel(chest.sourceType)}
                            </span>
                            <p className="text-sm font-extrabold text-white mt-0.5 truncate">Mystery Chest</p>
                            {chest.note && (
                              <p className="text-[0.68rem] text-gray-400 mt-0.5 line-clamp-2">{chest.note}</p>
                            )}
                          </div>
                          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#eb008b]/30 to-[#b500ff]/30 border border-[#eb008b]/40 flex items-center justify-center shrink-0">
                            <Gift size={18} className="text-[#ff85cb]" />
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!canOpenChests || isOpening}
                          onClick={() => void handleOpenChest(chest.id)}
                          className="w-full min-h-[42px] rounded-xl bg-gradient-to-r from-[#eb008b] to-[#b500ff] text-white text-xs font-extrabold uppercase tracking-wider hover:opacity-90 disabled:opacity-40 transition-opacity"
                        >
                          {isOpening
                            ? 'Opening...'
                            : summary?.pausedBelowFloor
                              ? 'Refreshing Soon'
                              : dailyLimitReached || weeklyLimitReached
                                ? 'Cap Reached'
                                : 'Open Chest'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Item Inventory */}
            <div className="space-y-2 pt-2 border-t border-white/10">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-gray-200 flex items-center gap-1.5">
                <Package size={13} className="text-[#00d4ff]" />
                Item Inventory ({storedInventory.length})
              </h4>

              {storedInventory.length === 0 ? (
                <p className="text-xs text-gray-500">
                  Boosts, Streak Shields, Arena Tickets, and Fee-Free Vouchers won from chests appear here.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {storedInventory.map((item) => {
                    const isBoost = item.itemType === 'boost_24h';
                    const isActivating = activatingId === item.id;
                    const boostBlocked = isBoost && Boolean(summary?.activeBoostItem);
                    return (
                      <div
                        key={item.id}
                        className="bg-black/40 border border-white/10 rounded-xl p-3 flex flex-col justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                            {getInventoryIcon(item.itemType)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-extrabold text-white truncate">{item.label}</p>
                            <p className="text-[0.65rem] text-gray-400 tabular-nums mt-0.5">
                              {isBoost
                                ? `+${item.valueNum}% boost · 1 active at a time`
                                : item.itemType === 'arena_ticket'
                                  ? `Value: P${item.valueNum.toLocaleString()}`
                                  : `Uses left: ${item.remainingUses}`}
                            </p>
                          </div>
                        </div>

                        {isBoost ? (
                          <button
                            type="button"
                            disabled={boostBlocked || isActivating}
                            title={
                              boostBlocked
                                ? 'Wait for your current timed boost to expire before activating another.'
                                : undefined
                            }
                            onClick={() => void handleActivateBoost(item.id)}
                            className="w-full min-h-[38px] rounded-lg bg-[#00ff88]/20 hover:bg-[#00ff88]/30 border border-[#00ff88]/40 text-[#00ff88] text-[0.68rem] font-extrabold uppercase tracking-wider disabled:opacity-40 transition-colors"
                          >
                            {isActivating
                              ? 'Activating...'
                              : boostBlocked
                                ? 'Boost Active (Wait)'
                                : 'Activate Boost'}
                          </button>
                        ) : (
                          <span className="inline-flex items-center justify-center w-full py-1.5 rounded-lg bg-white/5 border border-white/10 text-[0.62rem] font-bold uppercase text-gray-400">
                            Ready for upcoming redemption
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Recent Openings */}
            {(summary?.recentOpened.length ?? 0) > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-white/10">
                <h4 className="text-[0.68rem] font-extrabold uppercase tracking-wider text-gray-400">
                  Recent Openings
                </h4>
                <div className="space-y-1">
                  {summary?.recentOpened.slice(0, 5).map((grant) => {
                    const roll = grant.rollResult;
                    const style = roll ? RARITY_STYLES[roll.rarity] : RARITY_STYLES.common;
                    return (
                      <div
                        key={grant.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs bg-black/30 border border-white/5 rounded-lg px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`text-[0.55rem] font-extrabold uppercase px-1.5 py-0.5 rounded border ${style.badge}`}
                          >
                            {roll?.rarity ?? 'common'}
                          </span>
                          <span className="text-white font-semibold truncate">
                            {roll ? `${roll.label} (${formatRollSummary(roll)})` : 'Opened'}
                          </span>
                        </div>
                        <span className="text-[0.65rem] text-gray-500 tabular-nums shrink-0">
                          {grant.openedAt ? new Date(grant.openedAt).toLocaleDateString() : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </DisplayWrapper>
  );
}
