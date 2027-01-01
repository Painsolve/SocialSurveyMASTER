import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  EyeOff,
  Flag,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import type { AdminCommunitySurvey, CommunitySurveyModerationStatus } from '../../types';
import InfoHint from './InfoHint';

interface CommunitySurveysModerationProps {
  isGlobalScope: boolean;
  selectedPlatform: string;
}

type StatusFilter = 'all' | CommunitySurveyModerationStatus;

const FILTER_OPTIONS: Array<{ value: StatusFilter; label: string; hint: string }> = [
  { value: 'all', label: 'All', hint: 'Show all Community Surveys on this platform across active, flagged, hidden, and removed states.' },
  { value: 'flagged', label: 'Flagged', hint: 'Surveys auto-hidden because open member reports hit the configured flag threshold.' },
  { value: 'active', label: 'Active', hint: 'Community Surveys currently visible to members in the Surveys tab.' },
  { value: 'hidden', label: 'Hidden', hint: 'Surveys temporarily hidden from public browse by staff pending follow-up.' },
  { value: 'removed', label: 'Removed', hint: 'Surveys permanently closed and removed by staff.' },
];

const STATUS_BADGE_CLASS: Record<CommunitySurveyModerationStatus, string> = {
  active: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  flagged: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  hidden: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  removed: 'bg-[#eb008b]/15 text-[#ff70c0] border-[#eb008b]/30',
};

export default function CommunitySurveysModeration({
  isGlobalScope,
  selectedPlatform,
}: CommunitySurveysModerationProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('flagged');
  const [surveys, setSurveys] = useState<AdminCommunitySurvey[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    if (isGlobalScope || !selectedPlatform || selectedPlatform === 'global') return;
    setLoading(true);
    setError(null);
    try {
      const res = await dataService.getAdminCommunitySurveys(selectedPlatform, statusFilter);
      setSurveys(res.surveys);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load Community Survey moderation queue.');
    } finally {
      setLoading(false);
    }
  }, [isGlobalScope, selectedPlatform, statusFilter]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleModerate = async (
    surveyId: string,
    action: 'approve' | 'restore' | 'hide' | 'remove'
  ) => {
    if (!selectedPlatform || isGlobalScope) return;
    setBusyId(surveyId);
    setError(null);
    setToast(null);
    try {
      const note = (notes[surveyId] ?? '').trim();
      await dataService.moderateAdminCommunitySurvey(selectedPlatform, surveyId, action, note);
      setToast(`Survey marked as ${action === 'approve' || action === 'restore' ? 'active' : action}. Host notification hook logged.`);
      await loadQueue();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Moderation action failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="glass-card p-4 rounded-xl space-y-3 border border-white/10">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert size={15} className="text-amber-300" />
            <h4 className="text-sm font-bold text-white">Community Surveys Moderation Queue</h4>
            <InfoHint text="Review member-hosted Community Surveys, inspect host risk/review status, read user reports, and approve, restore, hide, or remove items. Actions log an audit entry flagged for future host notifications." />
          </div>
          <p className="text-[0.68rem] text-gray-400 mt-0.5">
            Select a specific platform above to inspect flagged items and host statuses.
          </p>
        </div>
        {!isGlobalScope && selectedPlatform && selectedPlatform !== 'global' && (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadQueue()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[0.7rem] text-gray-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
            <InfoHint text="Reloads the Community Survey moderation queue for the currently selected platform." />
          </div>
        )}
      </div>

      {isGlobalScope || !selectedPlatform || selectedPlatform === 'global' ? (
        <p className="text-xs text-gray-400 bg-black/30 border border-white/10 rounded-lg px-3 py-2.5">
          Switch from <strong className="text-white">Global Defaults</strong> to a specific platform to view and moderate user-created Community Surveys.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_OPTIONS.map((opt) => (
              <div key={opt.value} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setStatusFilter(opt.value)}
                  className={`px-2.5 py-1 rounded-lg text-[0.7rem] font-semibold border transition-colors cursor-pointer ${
                    statusFilter === opt.value
                      ? 'bg-[#00d4ff]/20 border-[#00d4ff]/50 text-[#7ae9ff]'
                      : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
                <InfoHint text={opt.hint} />
              </div>
            ))}
          </div>

          {error && (
            <div className="text-xs text-[#ff70c0] bg-[#eb008b]/10 border border-[#eb008b]/30 rounded-lg px-3 py-2 flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {toast && (
            <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2 flex items-center gap-2">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>{toast}</span>
            </div>
          )}

          {loading ? (
            <p className="text-xs text-gray-400 py-4 text-center">Loading moderation queue...</p>
          ) : surveys.length === 0 ? (
            <div className="text-xs text-gray-400 bg-black/25 border border-white/10 rounded-lg px-3 py-4 text-center">
              No {statusFilter === 'all' ? '' : `${statusFilter} `}Community Surveys found on this platform.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
              {surveys.map((item) => {
                const isBusy = busyId === item.id;
                const riskFlagged =
                  item.host.riskStatus === 'blocked' ||
                  item.host.riskStatus === 'watchlist' ||
                  item.host.reviewStatus === 'pending_review' ||
                  item.host.reviewStatus === 'confirmed_blocked';

                return (
                  <div
                    key={item.id}
                    className="bg-black/35 border border-white/10 rounded-lg p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <MessageSquareText size={13} className="text-[#00d4ff] shrink-0" />
                          <span className="text-xs font-bold text-white truncate">{item.title}</span>
                          <span
                            className={`text-[0.6rem] uppercase font-bold px-1.5 py-0.5 rounded border ${STATUS_BADGE_CLASS[item.moderationStatus]}`}
                          >
                            {item.moderationStatus}
                          </span>
                          {item.isBoosted && (
                            <span className="text-[0.6rem] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              Boosted {item.hostSpendP} P
                            </span>
                          )}
                          {item.flagCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[0.6rem] font-bold px-1.5 py-0.5 rounded bg-[#eb008b]/15 text-[#ff70c0] border border-[#eb008b]/30">
                              <Flag size={10} />
                              {item.flagCount} flag{item.flagCount === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                        {item.description && (
                          <p className="text-[0.68rem] text-gray-300 mt-1">{item.description}</p>
                        )}
                      </div>
                      <span className="text-[0.65rem] text-gray-400 shrink-0">
                        {item.questionCount}Q · {item.completionsCount} replies
                      </span>
                    </div>

                    {/* Host Inspection */}
                    <div className="flex flex-wrap items-center gap-2 text-[0.65rem] bg-white/[0.03] border border-white/5 rounded-md px-2.5 py-1.5">
                      <span className="text-gray-400">Host:</span>
                      <span className="font-semibold text-white">
                        {item.host.username ?? 'Unknown'} (Lvl {item.host.level})
                      </span>
                      <span className="text-gray-500">·</span>
                      <span className={item.host.status === 'active' ? 'text-emerald-300' : 'text-[#ff70c0]'}>
                        Account: {item.host.status}
                      </span>
                      <span className="text-gray-500">·</span>
                      <span className={riskFlagged ? 'text-amber-300 font-semibold' : 'text-gray-300'}>
                        Risk: {item.host.riskStatus} / Review: {item.host.reviewStatus}
                      </span>
                      <InfoHint text="Inspects the survey host's account status, risk tier, and fraud review state. Blocked and pending_review accounts cannot publish or earn from Community Surveys." />
                    </div>

                    {/* Flags list */}
                    {item.flags.length > 0 && (
                      <div className="space-y-1 pl-2 border-l-2 border-amber-500/40">
                        {item.flags.map((f) => (
                          <div key={f.id} className="text-[0.65rem] text-gray-300 flex flex-wrap items-center gap-1.5">
                            <span className="uppercase font-bold text-amber-300">{f.reason}</span>
                            <span className="text-gray-500">by {f.reporterUsername ?? 'member'}</span>
                            {f.details && <span className="text-gray-200">— “{f.details}”</span>}
                            <span className="text-[0.58rem] px-1 rounded bg-white/10 text-gray-300">
                              {f.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Moderation Note & Actions */}
                    <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center pt-1">
                      <div className="flex-1 flex items-center gap-1.5">
                        <input
                          type="text"
                          value={notes[item.id] ?? item.moderationNote ?? ''}
                          onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          placeholder="Staff moderation note (visible to host under My Hosted)..."
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-[0.7rem] text-white outline-none focus:border-[#00d4ff]/50"
                        />
                        <InfoHint text="Optional reason shown to the host under My Hosted and saved in the moderation audit log (also queued for future host notifications)." />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {(item.moderationStatus !== 'active' || !item.isActive) && (
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleModerate(item.id, item.moderationStatus === 'flagged' ? 'approve' : 'restore')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[0.68rem] font-semibold text-emerald-300 cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 size={12} />
                              {item.moderationStatus === 'flagged' ? 'Approve' : 'Restore'}
                            </button>
                            <InfoHint text="Sets survey back to Active, makes it visible to members again, and marks open flags as dismissed." />
                          </div>
                        )}
                        {item.moderationStatus !== 'hidden' && item.moderationStatus !== 'removed' && (
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleModerate(item.id, 'hide')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-[0.68rem] font-semibold text-indigo-300 cursor-pointer disabled:opacity-50"
                            >
                              <EyeOff size={12} />
                              Hide
                            </button>
                            <InfoHint text="Temporarily hides this survey from public browse without permanently closing it, and marks open flags as actioned." />
                          </div>
                        )}
                        {item.moderationStatus !== 'removed' && (
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleModerate(item.id, 'remove')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#eb008b]/15 hover:bg-[#eb008b]/25 border border-[#eb008b]/30 text-[0.68rem] font-semibold text-[#ff70c0] cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 size={12} />
                              Remove
                            </button>
                            <InfoHint text="Permanently deactivates and removes this survey from public browse, and marks open flags as actioned." />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
