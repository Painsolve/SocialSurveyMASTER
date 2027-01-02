import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eraser, EyeOff, Flag, RefreshCw, ShieldAlert } from 'lucide-react';
import { dataService } from '../../services/dataService';
import InfoHint from './InfoHint';

type ReportStatusFilter = 'open' | 'all' | 'actioned' | 'dismissed';
type ReportResolutionAction = 'dismiss' | 'clear_bio' | 'hide_profile' | 'hide_and_clear';

interface ProfileReportItem {
  id: string;
  reportedUserId: string;
  reportedUsername: string;
  reportedBio: string | null;
  reportedPublicEnabled: boolean;
  reporterUsername: string;
  reason: 'inappropriate_bio' | 'impersonation' | 'spam_scam' | 'harassment' | 'other';
  details: string;
  status: 'open' | 'dismissed' | 'actioned';
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

interface AdminProfileReportsPanelProps {
  selectedPlatform: string;
  canManageModeration: boolean;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

const REASON_LABELS: Record<ProfileReportItem['reason'], string> = {
  inappropriate_bio: 'Inappropriate bio',
  impersonation: 'Impersonation',
  spam_scam: 'Spam / scam',
  harassment: 'Harassment',
  other: 'Other',
};

const STATUS_BADGE: Record<ProfileReportItem['status'], string> = {
  open: 'bg-rose-500/20 border-rose-500/40 text-rose-200',
  actioned: 'bg-[#00d4ff]/15 border-[#00d4ff]/35 text-[#00d4ff]',
  dismissed: 'bg-white/10 border-white/20 text-gray-300',
};

function formatDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminProfileReportsPanel({
  selectedPlatform,
  canManageModeration,
  onNotify,
}: AdminProfileReportsPanelProps) {
  const [statusFilter, setStatusFilter] = useState<ReportStatusFilter>('open');
  const [reports, setReports] = useState<ProfileReportItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const apiStatus = statusFilter === 'all' ? undefined : statusFilter;
      const res = await dataService.getAdminProfileReports(selectedPlatform, apiStatus);
      setReports(res.reports);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load profile reports.', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedPlatform, statusFilter, onNotify]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleResolve = async (report: ProfileReportItem, action: ReportResolutionAction) => {
    if (!canManageModeration || busyId) return;
    setBusyId(report.id);
    try {
      await dataService.resolveAdminProfileReport(
        selectedPlatform,
        report.id,
        action,
        notes[report.id]?.trim()
      );
      const labelMap: Record<ReportResolutionAction, string> = {
        dismiss: 'dismissed',
        clear_bio: 'bio cleared',
        hide_profile: 'profile hidden',
        hide_and_clear: 'profile hidden & bio cleared',
      };
      onNotify(`Report for @${report.reportedUsername}: ${labelMap[action]}.`, 'success');
      setNotes((prev) => {
        const next = { ...prev };
        delete next[report.id];
        return next;
      });
      await loadReports();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to resolve report.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const openCount = reports.filter((r) => r.status === 'open').length;

  return (
    <div className="bg-[#0f0f17] border border-white/10 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300">
            <Flag size={16} />
          </div>
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
              <span>Public Profile Reports</span>
              <InfoHint
                label="Public Profile Reports info"
                text="Review member-submitted reports about public profiles (bios, impersonation, spam, harassment). Actions write to the staff audit log."
              />
            </h3>
            <p className="text-[0.68rem] text-gray-400">
              {statusFilter === 'open'
                ? `${openCount} open ${openCount === 1 ? 'report' : 'reports'} awaiting review`
                : `${reports.length} ${reports.length === 1 ? 'report' : 'reports'} shown`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[0.65rem] font-bold uppercase text-gray-400">
            <span>Status</span>
            <InfoHint
              label="Filter reports by status"
              text="Switch between Open reports needing attention, Actioned reports, Dismissed reports, or All history."
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ReportStatusFilter)}
              className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/50"
            >
              <option value="open">Open</option>
              <option value="all">All</option>
              <option value="actioned">Actioned</option>
              <option value="dismissed">Dismissed</option>
            </select>
          </label>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReports()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-gray-200 disabled:opacity-40"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {loading && reports.length === 0 ? (
        <div className="space-y-2">
          <div className="h-16 rounded-xl bg-white/5 animate-pulse" />
          <div className="h-16 rounded-xl bg-white/5 animate-pulse" />
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-xl bg-black/30 border border-white/5 p-5 text-center text-xs text-gray-400 flex items-center justify-center gap-2">
          <CheckCircle2 size={15} className="text-[#00ff88]" />
          <span>No {statusFilter === 'all' ? '' : `${statusFilter} `}profile reports right now.</span>
        </div>
      ) : (
        <div className="space-y-3">
          {reports.map((report) => {
            const isBusy = busyId === report.id;
            return (
              <div
                key={report.id}
                className="rounded-xl bg-black/40 border border-white/10 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold text-white">@{report.reportedUsername}</span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[0.58rem] font-extrabold uppercase ${STATUS_BADGE[report.status]}`}
                      >
                        {report.status}
                      </span>
                      <span className="px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/15 text-amber-200 text-[0.58rem] font-bold uppercase">
                        {REASON_LABELS[report.reason] ?? report.reason}
                      </span>
                      {!report.reportedPublicEnabled && (
                        <span className="px-2 py-0.5 rounded border border-white/15 bg-white/5 text-gray-300 text-[0.58rem] font-bold uppercase">
                          Currently Hidden
                        </span>
                      )}
                    </div>
                    <p className="text-[0.68rem] text-gray-400">
                      Reported by <span className="text-gray-200 font-semibold">@{report.reporterUsername}</span> ·{' '}
                      {formatDate(report.createdAt)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-lg bg-[#0d0d14] border border-white/10 p-2.5 space-y-1">
                    <span className="text-[0.58rem] font-bold uppercase text-gray-400 block">
                      Current Member Bio
                    </span>
                    <p className="text-gray-200 leading-snug">
                      {report.reportedBio || <span className="italic text-gray-500">No bio set</span>}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#0d0d14] border border-white/10 p-2.5 space-y-1">
                    <span className="text-[0.58rem] font-bold uppercase text-gray-400 block">
                      Reporter Details
                    </span>
                    <p className="text-gray-200 leading-snug">
                      {report.details || <span className="italic text-gray-500">No extra details provided</span>}
                    </p>
                  </div>
                </div>

                {report.status === 'open' && canManageModeration ? (
                  <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      maxLength={240}
                      value={notes[report.id] ?? ''}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [report.id]: e.target.value }))
                      }
                      placeholder="Optional resolution note (audit log)"
                      className="flex-1 min-w-[200px] bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/50"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center">
                        <InfoHint
                          label="Profile report resolution actions info"
                          text="Dismiss keeps the profile as-is. Clear Bio wipes bio text. Hide Profile sets visibility to private. Hide & Clear does both."
                        />
                      </span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolve(report, 'dismiss')}
                        className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-[0.65rem] font-extrabold uppercase text-gray-200 disabled:opacity-40"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolve(report, 'clear_bio')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[0.65rem] font-extrabold uppercase text-amber-200 disabled:opacity-40"
                      >
                        <Eraser size={11} />
                        Clear Bio
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolve(report, 'hide_profile')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#00d4ff]/15 hover:bg-[#00d4ff]/25 border border-[#00d4ff]/35 text-[0.65rem] font-extrabold uppercase text-[#00d4ff] disabled:opacity-40"
                      >
                        <EyeOff size={11} />
                        Hide Profile
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolve(report, 'hide_and_clear')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/45 text-[0.65rem] font-extrabold uppercase text-rose-200 disabled:opacity-40"
                      >
                        <ShieldAlert size={11} />
                        Hide &amp; Clear
                      </button>
                    </div>
                  </div>
                ) : report.status !== 'open' ? (
                  <div className="pt-2 border-t border-white/5 text-[0.68rem] text-gray-400 flex flex-wrap items-center gap-2">
                    <span>
                      Resolved {report.resolvedAt ? formatDate(report.resolvedAt) : ''}
                      {report.resolutionNote ? ` · Note: "${report.resolutionNote}"` : ''}
                    </span>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
