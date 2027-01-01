import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Clock,
  Coins,
  Gift,
  Package,
  Shield,
  Sparkles,
  Ticket,
  X,
  Zap,
} from 'lucide-react';
import type {
  DropGrant,
  DropRarity,
  DropRewardItem,
  DropRewardType,
  DropRollResult,
  UserDropTablePreview,
} from '../types';

interface DropOpenModalProps {
  chest: DropGrant | null;
  tablePreview: UserDropTablePreview | null;
  sourceLabel: string;
  canOpen: boolean;
  disabledReason?: string | null;
  remainingSameType: number;
  onClose: () => void;
  onExecuteOpen: (grantId: string) => Promise<{
    rollResult: DropRollResult;
    nextSameTypeChest: DropGrant | null;
  } | null>;
  onSelectNextChest: (next: DropGrant) => void;
}

type ModalStage = 'preview' | 'rolling' | 'revealed';

const RARITY_META: Record<
  DropRarity,
  {
    label: string;
    border: string;
    bg: string;
    bar: string;
    text: string;
    badge: string;
    glow: string;
    particle: string;
  }
> = {
  common: {
    label: 'Common',
    border: 'border-white/20',
    bg: 'bg-white/[0.06]',
    bar: 'bg-gray-300',
    text: 'text-gray-200',
    badge: 'bg-white/10 text-gray-200 border-white/20',
    glow: 'rgba(229, 231, 235, 0.25)',
    particle: '#d1d5db',
  },
  uncommon: {
    label: 'Uncommon',
    border: 'border-[#00ff88]/50',
    bg: 'bg-[#00ff88]/12',
    bar: 'bg-[#00ff88]',
    text: 'text-[#00ff88]',
    badge: 'bg-[#00ff88]/15 text-[#00ff88] border-[#00ff88]/40',
    glow: 'rgba(0, 255, 136, 0.35)',
    particle: '#00ff88',
  },
  rare: {
    label: 'Rare',
    border: 'border-[#00d4ff]/55',
    bg: 'bg-[#00d4ff]/14',
    bar: 'bg-[#00d4ff]',
    text: 'text-[#00d4ff]',
    badge: 'bg-[#00d4ff]/15 text-[#00d4ff] border-[#00d4ff]/45',
    glow: 'rgba(0, 212, 255, 0.45)',
    particle: '#00d4ff',
  },
  epic: {
    label: 'Epic',
    border: 'border-[#eb008b]/70',
    bg: 'bg-gradient-to-br from-[#eb008b]/25 via-[#b500ff]/20 to-[#00d4ff]/10',
    bar: 'bg-gradient-to-r from-[#eb008b] to-[#b500ff]',
    text: 'text-[#ff7bc6]',
    badge: 'bg-[#eb008b]/25 text-[#ff85cb] border-[#eb008b]/55',
    glow: 'rgba(235, 0, 139, 0.55)',
    particle: '#eb008b',
  },
};

const REEL_TILE_WIDTH = 136; // px
const REEL_TILE_GAP = 10; // px
const REEL_STEP = REEL_TILE_WIDTH + REEL_TILE_GAP;
const REEL_TOTAL_TILES = 38;
const REEL_WINNER_INDEX = 29;

const BURST_PARTICLES = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2;
  const dist = 78 + (i % 3) * 28;
  return {
    id: i,
    x: Math.cos(angle) * dist,
    y: Math.sin(angle) * dist,
    size: i % 2 === 0 ? 7 : 5,
    delay: (i % 4) * 0.04,
  };
});

function getRewardTypeIcon(rewardType: DropRewardType, size = 16) {
  switch (rewardType) {
    case 'bonus_p':
      return <Coins size={size} className="text-[#00ff88]" />;
    case 'bonus_xp':
      return <Sparkles size={size} className="text-[#00d4ff]" />;
    case 'boost_24h':
      return <Zap size={size} className="text-[#fbbf24]" />;
    case 'streak_shield':
      return <Shield size={size} className="text-[#38bdf8]" />;
    case 'arena_ticket':
      return <Ticket size={size} className="text-[#c084fc]" />;
    case 'fee_free_payout_voucher':
      return <Package size={size} className="text-[#f472b6]" />;
    default:
      return <Gift size={size} className="text-gray-200" />;
  }
}

function formatRewardChip(item: DropRewardItem): string {
  switch (item.rewardType) {
    case 'bonus_p':
      return `+P${item.value.toLocaleString()}`;
    case 'bonus_xp':
      return `+${item.value.toLocaleString()} XP`;
    case 'boost_24h':
      return `+${item.value}% Boost (${item.durationHours ?? 24}h)`;
    case 'streak_shield':
      return item.value > 1 ? `${item.value}x Shield` : 'Streak Shield';
    case 'arena_ticket':
      return `P${item.value.toLocaleString()} Ticket`;
    case 'fee_free_payout_voucher':
      return item.value > 1 ? `${item.value}x Fee-Free` : 'Fee-Free Voucher';
    default:
      return item.label || `${item.value}`;
  }
}

function getChestAccent(tableKey: string) {
  if (tableKey.includes('point') || tableKey.includes('cash') || tableKey.includes('coin')) {
    return {
      gradient: 'from-[#00ff88]/30 via-[#059669]/25 to-black/50',
      border: 'border-[#00ff88]/45',
      icon: 'text-[#00ff88]',
      button: 'from-[#059669] to-[#00d4ff]',
    };
  }
  if (tableKey.includes('xp') || tableKey.includes('level')) {
    return {
      gradient: 'from-[#00d4ff]/30 via-[#2563eb]/25 to-black/50',
      border: 'border-[#00d4ff]/45',
      icon: 'text-[#00d4ff]',
      button: 'from-[#00d4ff] to-[#b500ff]',
    };
  }
  return {
    gradient: 'from-[#eb008b]/30 via-[#b500ff]/25 to-black/50',
    border: 'border-[#eb008b]/45',
    icon: 'text-[#ff85cb]',
    button: 'from-[#eb008b] to-[#b500ff]',
  };
}

export default function DropOpenModal({
  chest,
  tablePreview,
  sourceLabel,
  canOpen,
  disabledReason,
  remainingSameType,
  onClose,
  onExecuteOpen,
  onSelectNextChest,
}: DropOpenModalProps) {
  const prefersReducedMotion = useReducedMotion();
  const [stage, setStage] = useState<ModalStage>('preview');
  const [isRequesting, setIsRequesting] = useState(false);
  const [rollResult, setRollResult] = useState<DropRollResult | null>(null);
  const [nextChest, setNextChest] = useState<DropGrant | null>(null);
  const [reelItems, setReelItems] = useState<
    Array<{ id: string; label: string; rarity: DropRarity; primaryType: DropRewardType; isBundle: boolean }>
  >([]);
  const [reelShiftX, setReelShiftX] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setStage('preview');
    setIsRequesting(false);
    setRollResult(null);
    setNextChest(null);
    setReelItems([]);
    setReelShiftX(0);
    setErrorMsg(null);
  }, [chest?.id]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!chest) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage !== 'rolling' && !isRequesting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chest, stage, isRequesting, onClose]);

  const sortedEntries = useMemo(() => {
    const raw = tablePreview?.entries ?? [];
    return [...raw].sort((a, b) => b.probabilityPct - a.probabilityPct);
  }, [tablePreview]);

  if (!chest) return null;

  const accent = getChestAccent(chest.tableKey);
  const chestName = tablePreview?.label || (chest.tableKey === 'default' ? 'Mystery Chest' : chest.tableKey);

  const buildReelSequence = (winner: DropRollResult) => {
    const pool = tablePreview?.entries ?? [];
    const safePool =
      pool.length > 0
        ? pool
        : [
            {
              key: winner.entryKey,
              label: winner.label,
              rarity: winner.rarity,
              weight: 1,
              probabilityPct: 100,
              rewards: [{ rewardType: winner.rewardType, value: winner.awardedValue, label: winner.label }],
            },
          ];

    const tiles: Array<{
      id: string;
      label: string;
      rarity: DropRarity;
      primaryType: DropRewardType;
      isBundle: boolean;
    }> = [];

    for (let i = 0; i < REEL_TOTAL_TILES; i += 1) {
      if (i === REEL_WINNER_INDEX) {
        tiles.push({
          id: `win-${i}`,
          label: winner.label,
          rarity: winner.rarity,
          primaryType: winner.rewardType,
          isBundle: (winner.awardedItems?.length ?? 0) > 1,
        });
      } else {
        const pick = safePool[(i * 7 + Math.floor(Math.random() * safePool.length)) % safePool.length];
        tiles.push({
          id: `reel-${i}-${pick.key}`,
          label: pick.label,
          rarity: pick.rarity,
          primaryType: pick.rewards[0]?.rewardType ?? 'bonus_xp',
          isBundle: pick.rewards.length > 1,
        });
      }
    }
    return tiles;
  };

  const handleStartOpen = async () => {
    if (!canOpen || isRequesting || stage !== 'preview') return;
    setErrorMsg(null);
    setIsRequesting(true);
    try {
      const result = await onExecuteOpen(chest.id);
      if (!result) {
        setIsRequesting(false);
        return;
      }
      setRollResult(result.rollResult);
      setNextChest(result.nextSameTypeChest);

      if (prefersReducedMotion) {
        setStage('revealed');
        setIsRequesting(false);
        return;
      }

      const tiles = buildReelSequence(result.rollResult);
      setReelItems(tiles);
      setReelShiftX(0);
      setStage('rolling');
      setIsRequesting(false);

      // Slight micro jitter within the winning tile so it feels authentic while staying squarely inside the marker
      const microOffset = (Math.random() - 0.5) * 26;
      const targetX = REEL_WINNER_INDEX * REEL_STEP + REEL_TILE_WIDTH / 2 + microOffset;

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setReelShiftX(targetX);
        });
      });

      timerRef.current = window.setTimeout(() => {
        setStage('revealed');
      }, 2750);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not open this chest. Please try again.');
      setIsRequesting(false);
    }
  };

  const winnerRarityMeta = rollResult ? RARITY_META[rollResult.rarity] : RARITY_META.common;
  const awardedItemsList =
    rollResult?.awardedItems && rollResult.awardedItems.length > 0
      ? rollResult.awardedItems
      : rollResult
        ? [
            {
              rewardType: rollResult.rewardType,
              label: rollResult.label,
              requestedValue: rollResult.requestedValue,
              awardedValue: rollResult.awardedValue,
              durationHours: rollResult.durationHours,
            },
          ]
        : [];

  return createPortal(
    <div
      className="fixed inset-0 z-[4600] h-[100dvh] w-screen flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md"
      onClick={() => {
        if (stage !== 'rolling' && !isRequesting) onClose();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={`${chestName} opener`}
        initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94, y: 12 }}
        animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
        exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
        transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.22 }}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl border ${
          stage === 'revealed' ? winnerRarityMeta.border : accent.border
        } bg-[#0b0915] shadow-2xl`}
        style={
          stage === 'revealed'
            ? { boxShadow: `0 0 60px ${winnerRarityMeta.glow}` }
            : undefined
        }
      >
        {/* Top Close */}
        {stage !== 'rolling' && !isRequesting && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="absolute top-3.5 right-3.5 z-20 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-gray-200 inline-flex items-center justify-center transition-colors"
          >
            <X size={16} />
          </button>
        )}

        {/* Header Banner */}
        <div
          className={`relative p-5 sm:p-6 bg-gradient-to-b ${accent.gradient} border-b border-white/10 text-center`}
        >
          <span className="inline-flex items-center gap-1.5 text-[0.6rem] font-extrabold uppercase tracking-widest px-2.5 py-1 rounded-full bg-black/45 border border-white/15 text-[#00d4ff]">
            {sourceLabel}
          </span>

          <div className="mt-4 flex justify-center">
            <motion.div
              animate={
                stage === 'rolling' && !prefersReducedMotion
                  ? { rotate: [-4, 4, -4, 4, 0], scale: [1, 1.07, 1] }
                  : stage === 'revealed' && !prefersReducedMotion
                    ? { scale: [0.85, 1.12, 1] }
                    : { scale: 1 }
              }
              transition={
                stage === 'rolling'
                  ? { duration: 0.45, repeat: Infinity }
                  : { duration: 0.45, ease: [0.16, 1, 0.3, 1] }
              }
              className={`w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-black/50 border-2 ${
                stage === 'revealed' ? winnerRarityMeta.border : accent.border
              } flex items-center justify-center shadow-lg`}
            >
              {stage === 'revealed' ? (
                <Sparkles size={34} className={winnerRarityMeta.text} />
              ) : (
                <Gift size={34} className={accent.icon} />
              )}
            </motion.div>
          </div>

          <h2 className="mt-3 text-xl sm:text-2xl font-extrabold text-white tracking-tight">
            {stage === 'revealed' && rollResult ? rollResult.label : chestName}
          </h2>
          {stage === 'preview' && (
            <p className="mt-1 text-xs sm:text-sm text-gray-300 max-w-md mx-auto">
              {tablePreview?.description || chest.note || 'Unlock this chest to roll a verified random reward.'}
            </p>
          )}
          {stage === 'rolling' && (
            <p className="mt-1 text-xs font-bold uppercase tracking-widest text-[#00d4ff] animate-pulse">
              Unlocking your reward...
            </p>
          )}
          {stage === 'revealed' && rollResult && (
            <div className="mt-2 flex items-center justify-center gap-2">
              <span
                className={`text-[0.65rem] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${winnerRarityMeta.badge}`}
              >
                {winnerRarityMeta.label} Drop
              </span>
              {awardedItemsList.length > 1 && (
                <span className="text-[0.65rem] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border bg-[#b500ff]/25 border-[#b500ff]/50 text-[#e9b5ff]">
                  {awardedItemsList.length}-Prize Bundle
                </span>
              )}
            </div>
          )}
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 space-y-5">
          {errorMsg && (
            <div className="rounded-xl p-3 bg-red-500/15 border border-red-400/40 text-red-200 text-xs text-center">
              {errorMsg}
            </div>
          )}

          {/* Stage 1: Preview & Odds */}
          {stage === 'preview' && (
            <>
              {!canOpen && disabledReason && (
                <div className="rounded-xl p-3 bg-amber-500/15 border border-amber-400/40 text-amber-100 text-xs flex items-center gap-2">
                  <Clock size={15} className="shrink-0 text-amber-300" />
                  <span>{disabledReason}</span>
                </div>
              )}

              <button
                type="button"
                disabled={!canOpen || isRequesting}
                onClick={() => void handleStartOpen()}
                className={`w-full min-h-[50px] rounded-2xl bg-gradient-to-r ${accent.button} text-white text-sm font-extrabold uppercase tracking-wider shadow-lg hover:opacity-95 active:scale-[0.99] disabled:opacity-40 transition-all`}
              >
                {isRequesting
                  ? 'Rolling...'
                  : !canOpen
                    ? 'Temporarily Unavailable'
                    : `Unlock & Open ${chestName}`}
              </button>

              {/* Prize Pool & Exact Probabilities */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-gray-200">
                    Possible Prizes &amp; Probabilities
                  </h3>
                  <span className="text-[0.65rem] text-gray-400">Server-verified odds</span>
                </div>

                {sortedEntries.length === 0 ? (
                  <p className="text-xs text-gray-400 text-center py-4 bg-black/35 border border-white/10 rounded-xl">
                    Prize table is currently refreshing.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {sortedEntries.map((entry) => {
                      const rm = RARITY_META[entry.rarity];
                      return (
                        <div
                          key={entry.key}
                          className="rounded-xl bg-black/40 border border-white/10 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                                {getRewardTypeIcon(entry.rewards[0]?.rewardType ?? 'bonus_xp', 15)}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-extrabold text-white truncate">{entry.label}</p>
                                <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                  <span
                                    className={`text-[0.55rem] font-extrabold uppercase px-1.5 py-0.2 rounded border ${rm.badge}`}
                                  >
                                    {rm.label}
                                  </span>
                                  {entry.rewards.length > 1 && (
                                    <span className="text-[0.55rem] font-bold uppercase px-1.5 py-0.2 rounded bg-[#b500ff]/20 text-[#e09bff] border border-[#b500ff]/35">
                                      Bundle ({entry.rewards.length})
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                            <span className={`text-sm font-extrabold tabular-nums shrink-0 ${rm.text}`}>
                              {entry.probabilityPct % 1 === 0
                                ? `${entry.probabilityPct.toFixed(0)}%`
                                : `${entry.probabilityPct.toFixed(1)}%`}
                            </span>
                          </div>

                          {/* Probability bar */}
                          <div className="w-full h-1.5 rounded-full bg-white/5 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${rm.bar}`}
                              style={{ width: `${Math.max(2, Math.min(100, entry.probabilityPct))}%` }}
                            />
                          </div>

                          {/* Individual bundle prizes */}
                          {entry.rewards.length > 1 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {entry.rewards.map((rw, rIdx) => (
                                <span
                                  key={rIdx}
                                  className="inline-flex items-center gap-1 text-[0.62rem] font-bold px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-gray-200"
                                >
                                  {getRewardTypeIcon(rw.rewardType, 11)}
                                  {formatRewardChip(rw)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Stage 2: Spinning Prize Reel */}
          {stage === 'rolling' && (
            <div className="space-y-4 py-3">
              <div className="relative rounded-2xl bg-black/70 border border-white/15 py-5 overflow-hidden">
                {/* Side fade gradients */}
                <div className="pointer-events-none absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-[#0b0915] to-transparent z-10" />
                <div className="pointer-events-none absolute inset-y-0 right-0 w-16 bg-gradient-to-l from-[#0b0915] to-transparent z-10" />

                {/* Center selector needle */}
                <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] bg-[#00d4ff] shadow-[0_0_14px_#00d4ff] z-20" />
                <div className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[7px] border-r-[7px] border-t-[9px] border-l-transparent border-r-transparent border-t-[#00d4ff] z-20" />
                <div className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[7px] border-r-[7px] border-b-[9px] border-l-transparent border-r-transparent border-b-[#00d4ff] z-20" />

                {/* Moving reel track */}
                <div
                  className="flex items-stretch"
                  style={{
                    gap: `${REEL_TILE_GAP}px`,
                    paddingLeft: '50%',
                    transform: `translate3d(-${reelShiftX}px, 0, 0)`,
                    transition: reelShiftX > 0 ? 'transform 2.55s cubic-bezier(0.12, 0.85, 0.16, 1)' : 'none',
                  }}
                >
                  {reelItems.map((tile) => {
                    const rm = RARITY_META[tile.rarity];
                    return (
                      <div
                        key={tile.id}
                        style={{ width: `${REEL_TILE_WIDTH}px` }}
                        className={`shrink-0 rounded-xl border p-3 flex flex-col items-center justify-center gap-1.5 text-center ${rm.border} ${rm.bg}`}
                      >
                        <div className="w-9 h-9 rounded-lg bg-black/45 border border-white/10 flex items-center justify-center">
                          {getRewardTypeIcon(tile.primaryType, 18)}
                        </div>
                        <span className="text-[0.68rem] font-extrabold text-white line-clamp-2 leading-tight">
                          {tile.label}
                        </span>
                        <span className={`text-[0.52rem] font-extrabold uppercase ${rm.text}`}>
                          {tile.isBundle ? 'Bundle' : rm.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
              <p className="text-center text-xs text-gray-400">
                Spinning verified draw from <strong className="text-white">{chestName}</strong>...
              </p>
            </div>
          )}

          {/* Stage 3: Celebratory Reveal */}
          {stage === 'revealed' && rollResult && (
            <div className="relative space-y-4">
              {/* Particle Burst for Uncommon+ */}
              {!prefersReducedMotion && rollResult.rarity !== 'common' && (
                <div className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 w-0 h-0 z-10">
                  {BURST_PARTICLES.map((p) => (
                    <motion.span
                      key={p.id}
                      initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
                      animate={{ x: p.x, y: p.y, opacity: 0, scale: 0.4 }}
                      transition={{ duration: 0.9, delay: p.delay, ease: 'easeOut' }}
                      style={{
                        width: p.size,
                        height: p.size,
                        backgroundColor: winnerRarityMeta.particle,
                      }}
                      className="absolute rounded-full"
                    />
                  ))}
                </div>
              )}

              <AnimatePresence>
                <div className={`grid gap-2.5 ${awardedItemsList.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                  {awardedItemsList.map((item, idx) => (
                    <motion.div
                      key={`${item.rewardType}-${idx}`}
                      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 10 }}
                      animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                      transition={prefersReducedMotion ? { duration: 0 } : { delay: idx * 0.08 }}
                      className={`rounded-2xl border p-4 flex items-center gap-3 ${winnerRarityMeta.border} ${winnerRarityMeta.bg}`}
                    >
                      <div className="w-11 h-11 rounded-xl bg-black/50 border border-white/15 flex items-center justify-center shrink-0">
                        {getRewardTypeIcon(item.rewardType, 22)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[0.65rem] font-extrabold uppercase tracking-wider text-gray-300">
                          Added to your account
                        </p>
                        <p className="text-base sm:text-lg font-extrabold text-white truncate">
                          {formatRewardChip({
                            rewardType: item.rewardType,
                            value: item.awardedValue,
                            durationHours: item.durationHours,
                            label: item.label,
                          })}
                        </p>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </AnimatePresence>

              {rollResult.fallbackUsed && (
                <p className="text-[0.7rem] text-amber-200/90 text-center bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2">
                  An alternative bonus reward was awarded while cash reward pools refreshed.
                </p>
              )}

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                {nextChest && remainingSameType > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectNextChest(nextChest)}
                    className={`flex-1 min-h-[46px] rounded-xl bg-gradient-to-r ${accent.button} text-white text-xs font-extrabold uppercase tracking-wider hover:opacity-95 transition-opacity`}
                  >
                    Open Another ({remainingSameType} left)
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className={`${
                    nextChest && remainingSameType > 0 ? 'sm:w-36' : 'w-full'
                  } min-h-[46px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-extrabold uppercase tracking-wider transition-colors`}
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>,
    document.body
  );
}
