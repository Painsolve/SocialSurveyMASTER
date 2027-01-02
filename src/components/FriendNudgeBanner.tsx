import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Clock, X } from 'lucide-react';
import { dataService } from '../services/dataService';
import type { InAppNudge } from '../types';

interface FriendNudgeBannerProps {
  enabled: boolean;
  onOpenFriends?: () => void;
}

export default function FriendNudgeBanner({ enabled, onOpenFriends }: FriendNudgeBannerProps) {
  const [nudges, setNudges] = useState<InAppNudge[]>([]);
  const [snoozeHours, setSnoozeHours] = useState(24);
  const [nudgesEnabled, setNudgesEnabled] = useState(true);

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await dataService.getNudges();
      setNudgesEnabled(res.nudgesEnabled);
      setSnoozeHours(res.snoozeHoursDefault || 24);
      setNudges(res.nudges);
    } catch {
      // Non-blocking banner
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!enabled || !nudgesEnabled || nudges.length === 0) return null;

  const act = async (nudge: InAppNudge, action: 'dismiss' | 'snooze') => {
    setNudges((prev) => prev.filter((n) => n.nudgeKey !== nudge.nudgeKey));
    try {
      await dataService.updateNudgeState({
        nudgeKey: nudge.nudgeKey,
        windowStartIso: nudge.windowStartIso,
        action,
        snoozeHours: action === 'snooze' ? snoozeHours : undefined,
      });
    } catch {
      void load();
    }
  };

  const disableAll = async () => {
    setNudgesEnabled(false);
    setNudges([]);
    try {
      await dataService.updateNudgePreferences(false);
    } catch {
      void load();
    }
  };

  return (
    <div className="space-y-2 mb-4">
      {nudges.map((nudge) => (
        <div
          key={`${nudge.nudgeKey}:${nudge.windowStartIso}`}
          className="rounded-xl border border-[#00d4ff]/30 bg-[#00d4ff]/8 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <Bell size={14} className="text-[#00d4ff] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-white">{nudge.title}</div>
              <div className="text-[0.7rem] text-gray-300">{nudge.message}</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenFriends && (
              <button
                type="button"
                onClick={onOpenFriends}
                className="px-2.5 py-1 rounded-lg bg-[#00d4ff] hover:bg-[#5ce1ff] text-black text-[0.65rem] font-extrabold uppercase"
              >
                {nudge.actionLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => void act(nudge, 'snooze')}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-gray-300"
              title={`Snooze ${snoozeHours}h`}
            >
              <Clock size={12} />
            </button>
            <button
              type="button"
              onClick={() => void act(nudge, 'dismiss')}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-gray-300"
              title="Dismiss for this week"
            >
              <X size={12} />
            </button>
            <button
              type="button"
              onClick={() => void disableAll()}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-gray-400 hover:text-gray-200"
              title="Turn off reminders"
            >
              <BellOff size={12} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
