import { useEffect, useState } from 'react';
import {
  Clock,
  Gift,
  Package,
  RefreshCw,
  Shield,
  Sparkles,
  Ticket,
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
import DropOpenModal from './DropOpenModal';

interface MysteryDropsPanelProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onNotify: (message: string, type?: 'success' | 'info' | 'error') => void;
  refreshTick?: number;
}

const RARITY_BADGE: Record<DropRarity, string> = {
  common: 'bg-white/10 text-gray-200 border-white/15',
  uncommon: 'bg-[#00ff88]/15 text-[#00ff88] border-[#00ff88]/35',
  rare: 'bg-[#00d4ff]/15 text-[#00d4ff] border-[#00d4ff]/40',
  epic: 'bg-[#eb008b]/25 text-[#ff85cb] border-[#eb008b]/50',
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

function getChestCardTheme(tableKey: string) {
  if (tableKey.includes('point') || tableKey.includes('cash') || tableKey.includes('coin')) {
    return {
      border: 'border-[#00ff88]/35',
      iconBg: 'from-[#00ff88]/25 to-[#059669]/25 border-[#00ff88]/40',
      iconColor: 'text-[#00ff88]',
      button: 'from-[#059669] to-[#00d4ff]',
    };
  }
  if (tableKey.includes('xp') || tableKey.includes('level')) {
    return {
      border: 'border-[#00d4ff]/35',
      iconBg: 'from-[#00d4ff]/25 to-[#2563eb]/25 border-[#00d4ff]/40',
      iconColor: 'text-[#00d4ff]',
      button: 'from-[#00d4ff] to-[#b500ff]',
    };
  }
  return {
    border: 'border-[#eb008b]/35',
    iconBg: 'from-[#eb008b]/30 to-[#b500ff]/30 border-[#eb008b]/40',
    iconColor: 'text-[#ff85cb]',
    button: 'from-[#eb008b] to-[#b500ff]',
  };
}

function formatRollSummary(roll: DropRollResult): string {
  if (roll.awardedItems && roll.awardedItems.length > 1) {
    return roll.awardedItems
      .map((item) => {
        if (item.rewardType === 'bonus_p') return `+P${item.awardedValue.toLocaleString()}`;
        if (item.rewardType === 'bonus_xp') return `+${item.awardedValue.toLocaleString()} XP`;
        if (item.rewardType === 'boost_24h') return `+${item.awardedValue}% Boost`;
        if (item.rewardType === 'streak_shield') return `${item.awardedValue}x Shield`;
        if (item.rewardType === 'arena_ticket') return `P${item.awardedValue} Ticket`;
        return item.label;
      })
      .join(' + ');
  }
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
  const [summary, setSummary] = useState<UserDropsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [activeModalChest, setActiveModalChest] = useState<DropGrant | null>(null);
  const [nowTick, setNowTick] = useState(0);

  const dropsGateType = user.displaySettings?.['feature.drops']?.type;

  const loadDrops = async () => {
    if (dropsGateType === 'hidden') {
      setLoading(false);
      return;
    }
    try {
      const data = await dataService.getDrops();
      setSummary(data);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.code === 'FEATURE_DISABLED' || err.status === 401)
      ) {
        return;
      }
      onNotify(err instanceof Error ? err.message : 'Could not load Mystery Chests.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (dropsGateType === 'hidden') {
      setLoading(false);
      return;
    }
    void loadDrops();
  }, [user.id, user.level, refreshTick, dropsGateType]);

  useEffect(() => {
    if (!summary?.activeBoostItem?.expiresAt) return;
    const timer = window.setInterval(() => setNowTick((t) => t + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [summary?.activeBoostItem?.expiresAt]);

  if (dropsGateType === 'hidden') {
    return null;
  }

  const handleExecuteOpen = async (
    grantId: string
  ): Promise<{ rollResult: DropRollResult; nextSameTypeChest: DropGrant | null } | null> => {
    try {
      const res = await dataService.openDrop(grantId);
      setSummary(res.summary);
      if (res.user) onUserUpdated(res.user);
      const tableKey = res.grant.tableKey;
      const nextSame = res.summary.sealedChests.find((c) => c.tableKey === tableKey) ?? null;
      return {
        rollResult: res.rollResult,
        nextSameTypeChest: nextSame,
      };
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return null;
      }
      void loadDrops();
      throw err;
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

  const modalTablePreview = activeModalChest
    ? summary?.tablePreviews?.[activeModalChest.tableKey] ?? summary?.tablePreviews?.default ?? null
    : null;
  const modalTableDisabled = modalTablePreview ? !modalTablePreview.enabled : false;
  const modalCanOpen = canOpenChests && !modalTableDisabled;
  const modalDisabledReason = !summary?.enabled
    ? 'Mystery Chest openings are currently paused.'
    : summary.pausedBelowFloor
      ? 'Rewards are temporarily refreshing — please try again soon. Your sealed chest is safe!'
      : modalTableDisabled
        ? `${modalTablePreview?.label ?? 'This chest'} is temporarily paused.`
        : dailyLimitReached
          ? 'You reached your daily chest open limit. Come back tomorrow!'
          : weeklyLimitReached
            ? 'You reached your weekly chest open limit. Try again next week!'
            : null;
  const remainingSameType = activeModalChest
    ? (summary?.sealedChests ?? []).filter((c) => c.tableKey === activeModalChest.tableKey).length
    : 0;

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
              Tap any chest to inspect prizes &amp; exact odds, then unlock it with an animated roll.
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
                All of your sealed chests are completely safe and waiting for you.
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
                    const theme = getChestCardTheme(chest.tableKey);
                    const tPreview = summary.tablePreviews?.[chest.tableKey] ?? summary.tablePreviews?.default;
                    const chestTitle =
                      tPreview?.label || (chest.tableKey === 'default' ? 'Mystery Chest' : chest.tableKey);
                    const prizeCount = tPreview?.entries.length ?? 0;
                    return (
                      <div
                        key={chest.id}
                        className={`bg-black/45 border ${theme.border} rounded-xl p-3.5 flex flex-col justify-between gap-3`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[0.6rem] font-extrabold uppercase tracking-wider text-[#00d4ff] block">
                              {formatSourceLabel(chest.sourceType)}
                            </span>
                            <p className="text-sm font-extrabold text-white mt-0.5 truncate">{chestTitle}</p>
                            <p className="text-[0.65rem] text-gray-400 mt-0.5">
                              {prizeCount > 0 ? `${prizeCount} possible prizes` : chest.note || 'Tap to inspect odds'}
                            </p>
                          </div>
                          <div
                            className={`w-10 h-10 rounded-xl bg-gradient-to-br ${theme.iconBg} border flex items-center justify-center shrink-0`}
                          >
                            <Gift size={18} className={theme.iconColor} />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveModalChest(chest)}
                          className={`w-full min-h-[42px] rounded-xl bg-gradient-to-r ${theme.button} text-white text-xs font-extrabold uppercase tracking-wider hover:opacity-90 transition-opacity`}
                        >
                          {canOpenChests && (tPreview?.enabled ?? true) ? 'Open & View Odds' : 'View Prizes & Odds'}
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
                    const badge = roll ? RARITY_BADGE[roll.rarity] : RARITY_BADGE.common;
                    const chestLabel =
                      roll?.tableLabel || summary.tablePreviews?.[grant.tableKey]?.label || grant.tableKey;
                    return (
                      <div
                        key={grant.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs bg-black/30 border border-white/5 rounded-lg px-3 py-2"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className={`text-[0.55rem] font-extrabold uppercase px-1.5 py-0.5 rounded border ${badge}`}>
                            {roll?.rarity ?? 'common'}
                          </span>
                          <span className="text-[0.6rem] uppercase font-bold text-gray-400">{chestLabel}</span>
                          <span className="text-white font-semibold truncate">
                            {roll ? formatRollSummary(roll) : 'Opened'}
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

      <DropOpenModal
        chest={activeModalChest}
        tablePreview={modalTablePreview}
        sourceLabel={activeModalChest ? formatSourceLabel(activeModalChest.sourceType) : 'Mystery Chest'}
        canOpen={modalCanOpen}
        disabledReason={modalDisabledReason}
        remainingSameType={remainingSameType}
        onClose={() => setActiveModalChest(null)}
        onExecuteOpen={handleExecuteOpen}
        onSelectNextChest={(next) => setActiveModalChest(next)}
      />
    </DisplayWrapper>
  );
}
