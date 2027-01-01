import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  Activity,
  Banknote,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
  Pause,
  Play,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { dataService } from '../services/dataService';
import type { ActivityFeedEventType, ActivityFeedItem, ActivityFeedResponse, DisplaySettings } from '../types';

interface LiveWinsTickerProps {
  displaySettings?: DisplaySettings;
  enabled?: boolean;
}

const POLL_INTERVAL_MS = 50_000;
const CYCLE_INTERVAL_MS = 4_800;

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function getEventMeta(eventType: ActivityFeedEventType) {
  switch (eventType) {
    case 'survey_milestone':
      return {
        icon: CheckCircle2,
        accent: 'text-[#00ff88]',
        bg: 'bg-[#00ff88]/15 border-[#00ff88]/30',
        pillLabel: 'Milestone',
      };
    case 'payout_paid':
      return {
        icon: Banknote,
        accent: 'text-[#00d4ff]',
        bg: 'bg-[#00d4ff]/15 border-[#00d4ff]/30',
        pillLabel: 'Paid Out',
      };
    case 'arena_streak':
      return {
        icon: Flame,
        accent: 'text-[#eb008b]',
        bg: 'bg-[#eb008b]/15 border-[#eb008b]/30',
        pillLabel: 'Streak',
      };
    case 'leaderboard_podium':
      return {
        icon: Trophy,
        accent: 'text-yellow-400',
        bg: 'bg-yellow-400/15 border-yellow-400/30',
        pillLabel: 'Podium',
      };
    case 'group_drop_win':
    case 'friend_vault_win':
    case 'drop_win':
    case 'friend_streak':
    default:
      return {
        icon: Sparkles,
        accent: 'text-[#b500ff]',
        bg: 'bg-[#b500ff]/15 border-[#b500ff]/30',
        pillLabel: 'Win',
      };
  }
}

export default function LiveWinsTicker({ displaySettings, enabled = true }: LiveWinsTickerProps) {
  const prefersReducedMotion = useReducedMotion();
  const [feed, setFeed] = useState<ActivityFeedResponse | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const gate = displaySettings?.['feature.activity_feed'];
  const isGateBlocked = gate?.type === 'hidden' || gate?.type === 'disabled';

  useEffect(() => {
    if (!enabled || isGateBlocked) return;
    let cancelled = false;

    const load = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const res = await dataService.getActivityFeed();
        if (!cancelled) {
          setFeed(res);
          setActiveIndex((prev) => (res.items.length > 0 ? prev % res.items.length : 0));
        }
      } catch {
        // Silent fail: ticker is non-critical ambient UI
      }
    };

    void load();
    const timer = window.setInterval(load, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled, isGateBlocked]);

  const items = feed?.items ?? [];

  useEffect(() => {
    if (prefersReducedMotion || paused || items.length <= 1) return;
    const cycle = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % items.length);
    }, CYCLE_INTERVAL_MS);
    return () => window.clearInterval(cycle);
  }, [prefersReducedMotion, paused, items.length]);

  const activeItem: ActivityFeedItem | undefined = useMemo(() => {
    if (items.length === 0) return undefined;
    return items[activeIndex % items.length];
  }, [items, activeIndex]);

  if (!enabled || isGateBlocked || !feed || !feed.enabled) {
    return null;
  }

  if (items.length === 0) {
    if (feed.emptyStateMode !== 'prompt') return null;
    return (
      <div
        className="glass-card-purple rounded-xl sm:rounded-2xl px-3.5 py-2.5 border border-white/10 flex items-center gap-2.5"
        aria-live="polite"
      >
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#00d4ff]/15 border border-[#00d4ff]/30 text-[#00d4ff] text-[0.6rem] font-extrabold uppercase tracking-wider shrink-0">
          <Activity size={12} />
          Live Wins
        </span>
        <p className="text-xs text-gray-300 truncate">
          No recent wins yet — complete a clean survey to spark the ticker.
        </p>
      </div>
    );
  }

  const meta = activeItem ? getEventMeta(activeItem.eventType) : getEventMeta('survey_milestone');
  const Icon = meta.icon;

  return (
    <div
      className="glass-card-purple rounded-xl sm:rounded-2xl px-3 py-2 sm:px-4 sm:py-2.5 border border-white/10 flex items-center gap-2.5 sm:gap-3"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-label="Live Wins activity ticker"
      aria-live="polite"
    >
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#eb008b]/15 border border-[#eb008b]/35 text-[#eb008b] text-[0.6rem] font-extrabold uppercase tracking-wider shrink-0">
        <span
          className={`w-1.5 h-1.5 rounded-full bg-[#00ff88] ${prefersReducedMotion ? '' : 'animate-pulse'}`}
          aria-hidden="true"
        />
        Live Wins
      </div>

      <div className="min-w-0 flex-1 overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          {activeItem && (
            <motion.div
              key={activeItem.id}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.22 }}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs min-w-0"
            >
              <span className={`inline-flex items-center justify-center w-5 h-5 rounded-md border shrink-0 ${meta.bg}`}>
                <Icon size={12} className={meta.accent} />
              </span>
              <span className="font-extrabold text-white truncate max-w-[140px]">{activeItem.actorHandle}</span>
              {activeItem.isMine && (
                <span className="text-[0.55rem] font-extrabold uppercase px-1.5 py-0.5 rounded bg-[#00d4ff]/20 text-[#00d4ff] border border-[#00d4ff]/40 shrink-0">
                  You
                </span>
              )}
              <span className="text-gray-300 truncate">{activeItem.label}</span>
              {activeItem.amountP !== null && activeItem.amountP > 0 && activeItem.eventType !== 'payout_paid' && (
                <span className="text-[0.62rem] font-extrabold tabular-nums px-1.5 py-0.5 rounded bg-[#00ff88]/15 text-[#00ff88] border border-[#00ff88]/30 shrink-0">
                  +P{activeItem.amountP.toLocaleString()}
                </span>
              )}
              {activeItem.amountXp !== null && activeItem.amountXp > 0 && (
                <span className="text-[0.62rem] font-extrabold tabular-nums px-1.5 py-0.5 rounded bg-[#00d4ff]/15 text-[#00d4ff] border border-[#00d4ff]/30 shrink-0">
                  +{activeItem.amountXp.toLocaleString()} XP
                </span>
              )}
              <span className="text-[0.62rem] text-gray-500 tabular-nums shrink-0 ml-auto hidden sm:inline">
                {formatRelativeTime(activeItem.createdAt)}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {items.length > 1 && (
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveIndex((prev) => (prev - 1 + items.length) % items.length)}
            aria-label="Previous win"
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Resume live wins ticker' : 'Pause live wins ticker'}
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            {paused ? <Play size={12} /> : <Pause size={12} />}
          </button>
          <button
            type="button"
            onClick={() => setActiveIndex((prev) => (prev + 1) % items.length)}
            aria-label="Next win"
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
