import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Layers,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Users,
  Wallet,
  Sparkles,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  BulkFraudAction,
  ClusterFreezeMode,
  FraudCaseDetail,
  FraudOverviewResponse,
  FraudPolicyConfig,
  FraudReviewStatus,
} from '../../types';
import InfoHint from './InfoHint';
import NumericInput from './NumericInput';

interface FraudInvestigationsPanelProps {
  platformId: string;
  initialFocusUserId?: string | null;
  onClearFocusUser?: () => void;
  onOpenUser?: (userId: string) => void;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

type QueueTab = 'needs_review' | 'clusters' | 'resolved';
type TimelineCategory = 'all' | 'auth' | 'profile' | 'referral' | 'payout' | 'earning' | 'staff';

const REVIEW_STATUS_META: Record<FraudReviewStatus, { label: string; cls: string }> = {
  pending_review: { label: 'Pending Review', cls: 'bg-red-500/20 border-red-500/50 text-red-300' },
  confirmed_blocked: { label: 'Blocked', cls: 'bg-red-600/25 border-red-500/60 text-red-200' },
  approved_hold: { label: 'Approved · Hold', cls: 'bg-amber-500/15 border-amber-500/40 text-amber-300' },
  approved: { label: 'Approved', cls: 'bg-[#00d4ff]/15 border-[#00d4ff]/40 text-[#00d4ff]' },
  cleared: { label: 'Cleared', cls: 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]' },
  whitelisted: { label: 'Whitelisted', cls: 'bg-purple-500/20 border-purple-400/40 text-purple-200' },
  none: { label: 'Flagged', cls: 'bg-orange-500/15 border-orange-500/40 text-orange-300' },
};

const FIELD_LABELS: Record<string, string> = {
  birthYear: 'Birth Yr',
  birthYear_close: 'Birth Yr (±1)',
  postalPrefix: 'Postcode',
  gender: 'Gender',
  countryCode: 'Country',
  educationLevel: 'Education',
  employmentStatus: 'Employment',
  householdIncomeBand: 'Income',
  industry: 'Industry',
  language: 'Language',
  householdSize: 'Household',
  hasChildren: 'Children',
};

function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtShortReason(code?: string): string {
  if (!code) return 'flagged';
  return code.replace(/_/g, ' ');
}

function riskScoreColor(score: number): string {
  if (score >= 80) return 'text-red-400';
  if (score >= 55) return 'text-orange-300';
  if (score >= 25) return 'text-amber-300';
  return 'text-[#00ff88]';
}

export default function FraudInvestigationsPanel({
  platformId,
  initialFocusUserId,
  onClearFocusUser,
  onOpenUser,
  onNotify,
}: FraudInvestigationsPanelProps) {
  const [overview, setOverview] = useState<FraudOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [queueTab, setQueueTab] = useState<QueueTab>('needs_review');
  const [search, setSearch] = useState('');

  const [selectedUserId, setSelectedUserId] = useState<string | null>(initialFocusUserId ?? null);
  const [viewMode, setViewMode] = useState<'user' | 'cluster'>('user');
  const [detail, setDetail] = useState<FraudCaseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [showPolicy, setShowPolicy] = useState(false);
  const [policyDraft, setPolicyDraft] = useState<FraudPolicyConfig | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [actionScope, setActionScope] = useState<'cluster' | 'single'>('cluster');
  const [actionNote, setActionNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);

  const [showResolvedSignals, setShowResolvedSignals] = useState(false);
  const [timelineMember, setTimelineMember] = useState<string>('all');
  const [timelineCategory, setTimelineCategory] = useState<TimelineCategory>('all');
  const [payoutBusyId, setPayoutBusyId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await dataService.getFraudOverview(platformId);
      setOverview(data);
      setPolicyDraft(data.policy);
    } catch (err: any) {
      onNotify(err?.message || 'Failed to load fraud overview.', 'error');
    } finally {
      setLoading(false);
    }
  }, [platformId, onNotify]);

  const loadDetail = useCallback(
    async (userId: string) => {
      setDetailLoading(true);
      setConfirmBlock(false);
      setTimelineMember('all');
      setTimelineCategory('all');
      try {
        const d = await dataService.getFraudCaseDetail(platformId, userId);
        setDetail(d);
        setActionScope(d.members.length > 1 ? 'cluster' : 'single');
      } catch (err: any) {
        onNotify(err?.message || 'Failed to load case report.', 'error');
      } finally {
        setDetailLoading(false);
      }
    },
    [platformId, onNotify]
  );

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (initialFocusUserId) {
      setViewMode('user');
      setSelectedUserId(initialFocusUserId);
      loadDetail(initialFocusUserId);
      onClearFocusUser?.();
    }
  }, [initialFocusUserId, loadDetail, onClearFocusUser]);

  const selectCase = (userId: string) => {
    setViewMode('user');
    setSelectedUserId(userId);
    setActionNote('');
    loadDetail(userId);
  };

  const selectCluster = (memberIds: string[], members?: Array<{ id: string; reviewStatus: FraudReviewStatus; riskScore: number }>) => {
    let anchorId = memberIds[0];
    if (members && members.length > 0) {
      const sorted = [...members].sort((a, b) => {
        const aPend = a.reviewStatus === 'pending_review' ? 1 : 0;
        const bPend = b.reviewStatus === 'pending_review' ? 1 : 0;
        if (bPend !== aPend) return bPend - aPend;
        return b.riskScore - a.riskScore;
      });
      anchorId = sorted[0].id;
    }
    if (!anchorId) return;
    setViewMode('cluster');
    setActionScope('cluster');
    setSelectedUserId(anchorId);
    setActionNote('');
    loadDetail(anchorId);
  };

  const handleSavePolicy = async () => {
    if (!policyDraft) return;
    setSavingPolicy(true);
    try {
      const updated = await dataService.updateFraudPolicy(platformId, policyDraft);
      setPolicyDraft(updated);
      setOverview((prev) => (prev ? { ...prev, policy: updated } : prev));
      onNotify('Fraud policy updated.', 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Failed to save fraud policy.', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleBulkAction = async (action: BulkFraudAction) => {
    if (!detail) return;
    const targetIds =
      viewMode === 'cluster' || actionScope === 'cluster' || action === 'whitelist' || action === 'remove_whitelist'
        ? detail.members.map((m) => m.id)
        : [detail.focusUserId];
    setActionBusy(true);
    try {
      await dataService.applyBulkFraudAction(platformId, {
        userIds: targetIds,
        action,
        reason: actionNote.trim() || undefined,
      });
      setActionNote('');
      setConfirmBlock(false);
      onNotify(
        `Applied "${action.replace(/_/g, ' ')}" to ${targetIds.length} account${targetIds.length === 1 ? '' : 's'}.`,
        'success'
      );
      await Promise.all([loadOverview(), loadDetail(detail.focusUserId)]);
    } catch (err: any) {
      onNotify(err?.message || 'Failed to apply decision.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handlePayoutDecision = async (payoutId: string, status: 'approved' | 'paid' | 'rejected') => {
    setPayoutBusyId(payoutId);
    try {
      await dataService.reviewAdminPayout(platformId, payoutId, {
        status,
        note: actionNote.trim() || `Reviewed from Fraud Investigations`,
      });
      onNotify(`Payout marked ${status}.`, 'success');
      if (detail) {
        await Promise.all([loadOverview(), loadDetail(detail.focusUserId)]);
      } else {
        await loadOverview();
      }
    } catch (err: any) {
      onNotify(err?.message || 'Failed to update payout.', 'error');
    } finally {
      setPayoutBusyId(null);
    }
  };

  const q = search.trim().toLowerCase();

  const filteredQueue = useMemo(() => {
    const list = overview?.queue ?? [];
    if (!q) return list;
    return list.filter(
      (item) =>
        item.username.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.ipSubnet.toLowerCase().includes(q) ||
        item.flags.some((f) => f.toLowerCase().includes(q)) ||
        item.primaryReason.toLowerCase().includes(q)
    );
  }, [overview, q]);

  const filteredClusters = useMemo(() => {
    const list = overview?.clusters ?? [];
    if (!q) return list;
    return list.filter(
      (c) =>
        c.ipSubnet.toLowerCase().includes(q) ||
        c.matchTypes.some((m) => m.toLowerCase().includes(q)) ||
        c.members.some(
          (m) => m.username.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
        )
    );
  }, [overview, q]);

  const filteredResolved = useMemo(() => {
    const list = overview?.resolved ?? [];
    if (!q) return list;
    return list.filter(
      (item) =>
        item.username.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.reviewStatus.toLowerCase().includes(q) ||
        item.reviewNote.toLowerCase().includes(q)
    );
  }, [overview, q]);

  const visibleSignals = useMemo(() => {
    const list = detail?.signals ?? [];
    return showResolvedSignals ? list : list.filter((s) => !s.resolvedAt);
  }, [detail, showResolvedSignals]);

  const visibleTimeline = useMemo(() => {
    const list = detail?.timeline ?? [];
    return list.filter((ev) => {
      if (timelineMember !== 'all' && ev.userId !== timelineMember) return false;
      if (timelineCategory !== 'all' && ev.category !== timelineCategory) return false;
      return true;
    });
  }, [detail, timelineMember, timelineCategory]);

  const summary = overview?.summary;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="glass-card-purple p-4 sm:p-5 rounded-2xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#eb008b]/15 border border-[#eb008b]/30 flex items-center justify-center shrink-0">
              <ShieldAlert size={18} className="text-[#eb008b]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold uppercase text-white tracking-wide truncate">
                Fraud & Investigations
              </h3>
              <p className="text-[0.65rem] text-gray-400">
                Cluster review queue, profile similarity comparison & bulk decisions for{' '}
                <strong className="text-[#00d4ff] uppercase">{platformId}</strong>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPolicy((v) => !v)}
              className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-[0.65rem] font-extrabold uppercase flex items-center gap-1.5 transition ${
                showPolicy
                  ? 'bg-[#eb008b]/20 border-[#eb008b]/50 text-[#eb008b]'
                  : 'glass-card border-white/15 text-gray-200 hover:border-white/30'
              }`}
            >
              <Settings2 size={14} /> Policy
            </button>
            <button
              type="button"
              onClick={() => {
                loadOverview();
                if (selectedUserId) loadDetail(selectedUserId);
              }}
              aria-label="Refresh fraud overview"
              className="min-h-[40px] min-w-[40px] glass-card p-2 rounded-xl text-gray-300 hover:text-white flex items-center justify-center"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Collapsible Policy Controls */}
        {showPolicy && policyDraft && (
          <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[0.65rem] font-extrabold uppercase text-[#00d4ff]">
                Auto-Freeze & Detection Policy
              </span>
              <span className="text-[0.6rem] text-gray-500">
                Auto-frozen accounts are locked pending review until staff decides.
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5">
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                  <span>Cluster Freeze Mode</span>
                  <InfoHint
                    label="Cluster Freeze Mode info"
                    text="Controls whether sharing hardware or network fingerprints automatically holds linked accounts. Off uses risk score only; Device Match Only holds accounts sharing a device ID; IP + Device holds shared subnets too."
                  />
                </label>
                <select
                  value={policyDraft.clusterFreezeMode}
                  onChange={(e) =>
                    setPolicyDraft({
                      ...policyDraft,
                      clusterFreezeMode: e.target.value as ClusterFreezeMode,
                    })
                  }
                  className="w-full bg-black/50 border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="off">Off (score threshold only)</option>
                  <option value="device_only">Device Match Only (Recommended)</option>
                  <option value="ip_and_device">IP + Device Clusters (Strict)</option>
                </select>
                <p className="text-[0.6rem] text-gray-500">
                  IP-only mode can affect households or shared mobile carrier IPs.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                  <span>Auto-Block Score Threshold (30–100)</span>
                  <InfoHint
                    label="Auto-Block Score Threshold info"
                    text="Cumulative risk score threshold (30–100) at which an account is automatically placed in Pending Review with payouts held until staff makes a verdict."
                  />
                </label>
                <NumericInput
                  min={30}
                  max={100}
                  integer
                  label="Auto-Block Score Threshold"
                  value={policyDraft.autoBlockScoreThreshold}
                  onChangeValue={(autoBlockScoreThreshold) =>
                    setPolicyDraft({
                      ...policyDraft,
                      autoBlockScoreThreshold,
                    })
                  }
                  className="w-full bg-black/50 border border-white/15 rounded-lg px-3 py-2 text-xs text-white font-mono tabular-nums outline-none"
                />
              </div>

              <label className="flex items-center gap-2.5 bg-black/30 border border-white/10 rounded-lg px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyDraft.freezeOnReferralOverlap}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, freezeOnReferralOverlap: e.target.checked })
                  }
                  className="accent-[#eb008b]"
                />
                <span className="text-[0.7rem] text-gray-200 flex items-center gap-1">
                  <span>Freeze both accounts on shared IP/device referral</span>
                  <InfoHint
                    label="Referral Overlap Freeze info"
                    text="Prevents self-referral bonus farming by placing both the referrer and invited account on hold when they share the same IP subnet or device fingerprint."
                  />
                </span>
              </label>

              <label className="flex items-center gap-2.5 bg-black/30 border border-white/10 rounded-lg px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyDraft.profileSimilarityEnabled}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, profileSimilarityEnabled: e.target.checked })
                  }
                  className="accent-[#eb008b]"
                />
                <span className="text-[0.7rem] text-gray-200 flex items-center gap-1">
                  <span>Flag matching profile info (age, gender, postcode, etc.)</span>
                  <InfoHint
                    label="Profile Similarity info"
                    text="Compares onboarding demographics across accounts in the same network/device cluster and emits similarity signals when multiple fields or exact identity tuples match."
                  />
                </span>
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingPolicy}
                onClick={handleSavePolicy}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#eb008b] text-white text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
              >
                {savingPolicy ? 'Saving...' : 'Save Policy'}
              </button>
            </div>
          </div>
        )}

        {/* 4 Summary Filter Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => setQueueTab('needs_review')}
            className={`text-left rounded-xl p-3 border transition ${
              queueTab === 'needs_review'
                ? 'bg-red-500/15 border-red-500/50'
                : 'bg-black/40 border-white/10 hover:border-white/25'
            }`}
          >
            <span className="text-[0.55rem] uppercase font-bold text-gray-400 block">Pending Review</span>
            <span className="text-lg font-extrabold font-mono tabular-nums text-red-300">
              {summary?.pendingReviewCount ?? 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setQueueTab('clusters')}
            className={`text-left rounded-xl p-3 border transition ${
              queueTab === 'clusters'
                ? 'bg-amber-500/15 border-amber-500/50'
                : 'bg-black/40 border-white/10 hover:border-white/25'
            }`}
          >
            <span className="text-[0.55rem] uppercase font-bold text-gray-400 block">Active Clusters</span>
            <span className="text-lg font-extrabold font-mono tabular-nums text-amber-300">
              {summary?.activeClustersCount ?? 0}
            </span>
          </button>

          <div className="rounded-xl p-3 border bg-black/40 border-white/10">
            <span className="text-[0.55rem] uppercase font-bold text-gray-400 flex items-center gap-1">
              <span>Payouts on Hold</span>
              <InfoHint
                label="Payouts on Hold info"
                text="Total pending withdrawal P across accounts currently frozen in Pending Review or Payout Hold. Approving & Restoring releases payout eligibility."
              />
            </span>
            <span className="text-lg font-extrabold font-mono tabular-nums text-[#eb008b]">
              P{summary?.totalHeldPayoutP ?? 0}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setQueueTab('resolved')}
            className={`text-left rounded-xl p-3 border transition ${
              queueTab === 'resolved'
                ? 'bg-[#00ff88]/15 border-[#00ff88]/40'
                : 'bg-black/40 border-white/10 hover:border-white/25'
            }`}
          >
            <span className="text-[0.55rem] uppercase font-bold text-gray-400 block">Cleared Today</span>
            <span className="text-lg font-extrabold font-mono tabular-nums text-[#00ff88]">
              {summary?.clearedTodayCount ?? 0}
            </span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT: Queue / Clusters / Resolved */}
        <div
          className={`lg:col-span-4 glass-card-purple rounded-2xl p-4 space-y-3 ${
            selectedUserId ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
              <span>Investigation Queues</span>
              <InfoHint
                label="Investigation Queues info"
                text="Review lists individual accounts awaiting triage. Clusters groups accounts linked by device, IP subnet, or referral overlap. Resolved shows historical verdicts."
              />
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 bg-black/40 p-1 rounded-xl border border-white/10">
            {(
              [
                { id: 'needs_review', label: 'Review', count: overview?.queue.length ?? 0 },
                { id: 'clusters', label: 'Clusters', count: overview?.clusters.length ?? 0 },
                { id: 'resolved', label: 'Resolved', count: overview?.resolved.length ?? 0 },
              ] as Array<{ id: QueueTab; label: string; count: number }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setQueueTab(t.id)}
                className={`min-h-[36px] rounded-lg px-2 py-1 text-[0.6rem] font-extrabold uppercase transition ${
                  queueTab === t.id
                    ? 'bg-[#eb008b]/25 text-white border border-[#eb008b]/40'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>

          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, email, subnet, flag..."
              className="w-full bg-black/40 border border-white/10 rounded-xl pl-8 pr-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]/50"
            />
          </div>

          <div className="space-y-2 max-h-[65vh] overflow-y-auto pr-0.5">
            {loading && !overview ? (
              <p className="text-xs text-gray-500 py-8 text-center">Loading investigation queue...</p>
            ) : queueTab === 'clusters' ? (
              filteredClusters.length === 0 ? (
                <p className="text-xs text-gray-500 py-8 text-center">No linked clusters detected.</p>
              ) : (
                filteredClusters.map((c) => {
                  const active = viewMode === 'cluster' && selectedUserId ? c.memberIds.includes(selectedUserId) : false;
                  return (
                    <button
                      key={c.clusterId}
                      type="button"
                      onClick={() => selectCluster(c.memberIds, c.members)}
                      className={`w-full text-left rounded-xl p-3 border transition space-y-1.5 ${
                        active
                          ? 'bg-[#eb008b]/15 border-[#eb008b]/50'
                          : 'bg-[#0d0d14] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
                          <Layers size={13} className="text-amber-300" />
                          {c.members.length} Linked Accounts
                        </span>
                        {c.whitelisted ? (
                          <span className="px-1.5 py-0.5 rounded border text-[0.5rem] font-extrabold uppercase bg-purple-500/20 border-purple-400/40 text-purple-200">
                            Whitelisted
                          </span>
                        ) : c.pendingReviewCount > 0 ? (
                          <span className="px-1.5 py-0.5 rounded border text-[0.5rem] font-extrabold uppercase bg-red-500/20 border-red-500/50 text-red-300">
                            {c.pendingReviewCount} Pending
                          </span>
                        ) : (
                          <span className={`text-[0.65rem] font-mono font-extrabold ${riskScoreColor(c.maxRiskScore)}`}>
                            Max {c.maxRiskScore}
                          </span>
                        )}
                      </div>
                      <p className="text-[0.65rem] text-gray-300 truncate">
                        {c.members.map((m) => m.username).join(', ')}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[0.58rem] text-gray-400 font-mono">
                        <span>{c.matchTypes.map(fmtShortReason).join(' · ')}</span>
                        {c.ipSubnet && <span>· {c.ipSubnet}</span>}
                      </div>
                      <div className="flex justify-between text-[0.6rem] font-mono text-gray-400">
                        <span>Bal: P{c.totalBalanceP}</span>
                        <span className={c.totalPendingPayoutP > 0 ? 'text-[#eb008b] font-bold' : ''}>
                          Pending: P{c.totalPendingPayoutP}
                        </span>
                      </div>
                    </button>
                  );
                })
              )
            ) : (
              (queueTab === 'needs_review' ? filteredQueue : filteredResolved).length === 0 ? (
                <p className="text-xs text-gray-500 py-8 text-center">
                  {queueTab === 'needs_review' ? 'Queue is clear — no accounts need review.' : 'No resolved cases yet.'}
                </p>
              ) : (
                (queueTab === 'needs_review' ? filteredQueue : filteredResolved).map((item) => {
                  const meta = REVIEW_STATUS_META[item.reviewStatus] ?? REVIEW_STATUS_META.none;
                  const active = viewMode === 'user' && selectedUserId === item.userId;
                  return (
                    <button
                      key={item.userId}
                      type="button"
                      onClick={() => selectCase(item.userId)}
                      className={`w-full text-left rounded-xl p-3 border transition space-y-1.5 ${
                        active
                          ? 'bg-[#eb008b]/15 border-[#eb008b]/50'
                          : 'bg-[#0d0d14] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-white truncate">{item.username}</span>
                        <span className={`px-1.5 py-0.5 rounded border text-[0.5rem] font-extrabold uppercase shrink-0 ${meta.cls}`}>
                          {meta.label}
                        </span>
                      </div>
                      <p className="text-[0.6rem] text-gray-400 truncate">{item.email}</p>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[0.6rem] font-mono">
                        <span className={`font-extrabold ${riskScoreColor(item.riskScore)}`}>
                          Score {item.riskScore}
                        </span>
                        <span className="text-gray-400">
                          {item.clusterSize > 1 ? `${item.clusterSize} linked` : 'Solo'}
                        </span>
                        {item.pendingPayoutP > 0 && (
                          <span className="text-[#eb008b] font-bold">P{item.pendingPayoutP} held</span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[0.58rem] text-gray-500">
                        <span className="truncate">{fmtShortReason(item.primaryReason)}</span>
                        <span className="shrink-0">{fmtDate(item.reviewedAt || item.lastEvaluatedAt)}</span>
                      </div>
                    </button>
                  );
                })
              )
            )}
          </div>
        </div>

        {/* RIGHT: Unified Case Report */}
        <div
          className={`lg:col-span-8 glass-card-purple rounded-2xl p-4 sm:p-5 space-y-4 ${
            selectedUserId ? 'block' : 'hidden lg:block'
          }`}
        >
          {selectedUserId && (
            <button
              type="button"
              onClick={() => setSelectedUserId(null)}
              className="lg:hidden min-h-[36px] inline-flex items-center gap-1.5 text-[0.65rem] font-extrabold uppercase text-[#00d4ff]"
            >
              <ArrowLeft size={14} /> Back to Queue
            </button>
          )}

          {!selectedUserId ? (
            <div className="py-16 text-center space-y-2">
              <ShieldCheck size={32} className="mx-auto text-gray-600" />
              <p className="text-xs font-bold text-gray-300">Select an account or cluster to open the full investigation report.</p>
              <p className="text-[0.65rem] text-gray-500">
                Compare linked accounts, profile similarity, earnings exposure, payouts, signals, and timeline in one view.
              </p>
            </div>
          ) : detailLoading || !detail ? (
            <p className="text-xs text-gray-400 py-16 text-center">Building investigation report...</p>
          ) : (() => {
            const focus = detail.members.find((m) => m.isFocusUser) ?? detail.members[0];
            const statusMeta = REVIEW_STATUS_META[detail.caseRecord.reviewStatus] ?? REVIEW_STATUS_META.none;
            const isCluster = detail.members.length > 1;
            const isClusterMode = viewMode === 'cluster' && isCluster;
            const orderedMembers = [...detail.members].sort((a, b) => {
              const aPend = a.reviewStatus === 'pending_review' ? 1 : 0;
              const bPend = b.reviewStatus === 'pending_review' ? 1 : 0;
              if (bPend !== aPend) return bPend - aPend;
              if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
              return a.createdAt.localeCompare(b.createdAt);
            });
            const pendingCount = detail.members.filter((m) => m.reviewStatus === 'pending_review').length;
            const maxRiskScore = detail.members.reduce((max, m) => Math.max(max, m.riskScore), 0);
            const clusterMatchTypes = Array.from(new Set(detail.members.flatMap((m) => m.matchTypes))).sort();
            const clusterSubnets = Array.from(new Set(detail.members.map((m) => m.lastIpSubnet).filter(Boolean)));
            const effectiveScope: 'cluster' | 'single' = isClusterMode ? 'cluster' : actionScope;
            return (
              <>
                {/* Verdict Header */}
                <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    {isClusterMode ? (
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Layers size={16} className="text-amber-300 shrink-0" />
                          <h4 className="text-base font-extrabold text-white">
                            Cluster · {detail.members.length} Linked Accounts
                          </h4>
                          {detail.isWhitelisted ? (
                            <span className="px-2 py-0.5 rounded border text-[0.55rem] font-extrabold uppercase bg-purple-500/20 border-purple-400/40 text-purple-200">
                              Whitelisted
                            </span>
                          ) : pendingCount > 0 ? (
                            <span className="px-2 py-0.5 rounded border text-[0.55rem] font-extrabold uppercase bg-red-500/20 border-red-500/50 text-red-300">
                              {pendingCount} Pending Review
                            </span>
                          ) : null}
                          <span className={`text-xs font-mono font-extrabold ${riskScoreColor(maxRiskScore)}`}>
                            Max Score {maxRiskScore}
                          </span>
                        </div>
                        <p className="text-[0.65rem] text-gray-400">
                          {clusterMatchTypes.length > 0
                            ? clusterMatchTypes.map(fmtShortReason).join(' · ')
                            : 'Linked accounts'}
                          {clusterSubnets.length > 0 ? ` · ${clusterSubnets.join(', ')}` : ''}
                          {' · '}
                          <span className="text-gray-300 font-mono">
                            Bal P{detail.financialExposure.totalBalanceP}
                          </span>
                          {detail.financialExposure.totalPendingPayoutP > 0 && (
                            <span className="text-[#eb008b] font-bold font-mono">
                              {' · '}Pending P{detail.financialExposure.totalPendingPayoutP}
                            </span>
                          )}
                        </p>
                        <p className="text-[0.58rem] text-gray-500">
                          Actions apply to all {detail.members.length} accounts. Click any username in the table below to inspect individually.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-base font-extrabold text-white">{focus.username}</h4>
                          <span className={`px-2 py-0.5 rounded border text-[0.55rem] font-extrabold uppercase ${statusMeta.cls}`}>
                            {statusMeta.label}
                          </span>
                          <span className={`text-xs font-mono font-extrabold ${riskScoreColor(focus.riskScore)}`}>
                            Score {focus.riskScore}
                          </span>
                          {isCluster && (
                            <button
                              type="button"
                              onClick={() => setViewMode('cluster')}
                              className="px-2 py-0.5 rounded border bg-amber-500/10 border-amber-500/30 text-amber-300 text-[0.55rem] font-extrabold uppercase hover:bg-amber-500/20"
                            >
                              ← Cluster ({detail.members.length})
                            </button>
                          )}
                        </div>
                        <p className="text-[0.65rem] text-gray-400 break-all">
                          {focus.email} · Account: <strong className="uppercase text-gray-200">{focus.status}</strong> ·{' '}
                          {focus.payoutHold ? (
                            <span className="text-red-300 font-bold">Payout Hold Active</span>
                          ) : (
                            <span className="text-[#00ff88]">Payouts Allowed</span>
                          )}
                        </p>
                        {detail.caseRecord.reviewedAt && (
                          <p className="text-[0.6rem] text-gray-500">
                            Last reviewed {fmtDate(detail.caseRecord.reviewedAt)} by{' '}
                            {detail.caseRecord.reviewedByType || 'staff'}
                            {detail.caseRecord.reviewNote ? ` · "${detail.caseRecord.reviewNote}"` : ''}
                          </p>
                        )}
                      </div>
                    )}

                    {!isClusterMode && onOpenUser && (
                      <button
                        type="button"
                        onClick={() => onOpenUser(focus.id)}
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-white/5 border border-white/15 text-[0.6rem] font-extrabold uppercase text-gray-200 hover:border-[#00d4ff]/50"
                      >
                        User Overrides →
                      </button>
                    )}
                  </div>

                  {/* Scope & Actions */}
                  <div className="space-y-2.5 pt-2 border-t border-white/10">
                    {isCluster && !isClusterMode && (
                      <div className="flex flex-wrap items-center gap-2 text-[0.6rem]">
                        <span className="uppercase font-bold text-gray-400 flex items-center gap-1">
                          <span>Apply action to:</span>
                          <InfoHint
                            label="Action Scope info"
                            text="Apply your verdict either to every linked account in the cluster at once or only to the single focused account."
                          />
                        </span>
                        <button
                          type="button"
                          onClick={() => setActionScope('cluster')}
                          className={`min-h-[30px] px-2.5 py-1 rounded-lg border font-extrabold uppercase ${
                            effectiveScope === 'cluster'
                              ? 'bg-[#eb008b]/20 border-[#eb008b]/50 text-white'
                              : 'bg-black/40 border-white/10 text-gray-400'
                          }`}
                        >
                          Entire Cluster ({detail.members.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setActionScope('single')}
                          className={`min-h-[30px] px-2.5 py-1 rounded-lg border font-extrabold uppercase ${
                            effectiveScope === 'single'
                              ? 'bg-[#00d4ff]/20 border-[#00d4ff]/50 text-white'
                              : 'bg-black/40 border-white/10 text-gray-400'
                          }`}
                        >
                          {focus.username} Only
                        </button>
                      </div>
                    )}

                    <input
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                      placeholder="Audit note / reason for verdict (optional)..."
                      className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]/50"
                    />

                    <div className="flex items-center gap-1.5 text-[0.58rem] uppercase font-bold text-gray-400">
                      <span>Verdict Actions</span>
                      <InfoHint
                        label="Verdict Actions info"
                        text="Approve & Restore restores login, leaderboards, and payouts. Approve w/ Hold unlocks play while keeping payouts frozen. Keep Blocked locks account(s). Clear Signals resolves open flags. Whitelist Cluster marks shared households/offices safe."
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleBulkAction('approve_restore')}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#00d4ff]/15 border border-[#00d4ff]/40 text-[#00d4ff] text-[0.65rem] font-extrabold uppercase flex items-center gap-1 disabled:opacity-50"
                      >
                        <CheckCircle2 size={13} /> Approve & Restore
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleBulkAction('approve_hold')}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[0.65rem] font-extrabold uppercase flex items-center gap-1 disabled:opacity-50"
                      >
                        <AlertTriangle size={13} /> Approve w/ Hold
                      </button>
                      {confirmBlock ? (
                        <span className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleBulkAction('confirm_block')}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-red-600 text-white text-[0.65rem] font-extrabold uppercase"
                          >
                            Confirm Block
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmBlock(false)}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white/10 text-gray-300 text-[0.65rem] font-bold uppercase"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => setConfirmBlock(true)}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-300 text-[0.65rem] font-extrabold uppercase flex items-center gap-1 disabled:opacity-50"
                        >
                          <ShieldOff size={13} /> Keep Blocked
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleBulkAction('clear_signals')}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#00ff88]/15 border border-[#00ff88]/30 text-[#00ff88] text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                      >
                        Clear Signals
                      </button>
                      {isCluster && (
                        detail.isWhitelisted ? (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleBulkAction('remove_whitelist')}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-purple-500/20 border border-purple-400/40 text-purple-200 text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                          >
                            Remove Whitelist
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleBulkAction('whitelist')}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-purple-500/15 border border-purple-400/40 text-purple-200 text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                          >
                            Whitelist Cluster
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </div>

                {/* Automated / AI Review Slot */}
                <div className="bg-[#0d0d14] border border-white/10 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[0.65rem]">
                    <Sparkles size={14} className={detail.caseRecord.aiVerdict ? 'text-[#00d4ff]' : 'text-gray-500'} />
                    {detail.caseRecord.aiVerdict ? (
                      <span className="text-gray-200">
                        <strong className="uppercase text-[#00d4ff]">Automated Verdict: {detail.caseRecord.aiVerdict}</strong>
                        {detail.caseRecord.aiConfidence != null && ` (${Math.round(detail.caseRecord.aiConfidence * 100)}%)`}
                        {detail.caseRecord.aiSummary ? ` — ${detail.caseRecord.aiSummary}` : ''}
                      </span>
                    ) : (
                      <span className="text-gray-400">
                        Manual review mode — automated triage summary slot ready for future integration.
                      </span>
                    )}
                    <InfoHint
                      label="Automated Triage info"
                      text="Displays any automated risk verdict and confidence summary recorded on this case. Staff verdicts always take final precedence."
                    />
                  </div>
                </div>

                {/* Pairwise Demographic Overlap Summary */}
                {detail.demographicMatrix.memberComparisons.length > 0 && (
                  <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-2.5">
                    <span className="text-[0.65rem] font-extrabold uppercase text-amber-300 flex items-center gap-1.5">
                      <Users size={13} />
                      <span>Pairwise Overlap (Network &amp; Profile)</span>
                      <InfoHint
                        label="Pairwise Overlap info"
                        text="Compares each pair of linked accounts. Exact ID Match flags identical birth year + gender + postcode prefix; profile % shows overlap across saved demographic answers."
                      />
                    </span>
                    <div className="space-y-1.5">
                      {detail.demographicMatrix.memberComparisons.map((cmp) => (
                        <div
                          key={`${cmp.userAId}-${cmp.userBId}`}
                          className="bg-black/40 border border-white/10 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[0.65rem]"
                        >
                          <div className="space-y-0.5">
                            <span className="font-bold text-white">
                              {cmp.userAName} ↔ {cmp.userBName}
                            </span>
                            <div className="flex flex-wrap gap-1.5 text-[0.58rem] text-gray-400">
                              {cmp.networkLinkTypes.length > 0 && (
                                <span className="text-amber-300">
                                  {cmp.networkLinkTypes.map(fmtShortReason).join(', ')}
                                </span>
                              )}
                              {cmp.matchedFields.length > 0 && (
                                <span>
                                  · Profile: {cmp.matchedFields.map((f) => FIELD_LABELS[f] || f).join(', ')}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {cmp.exactIdentityTuple && (
                              <span className="px-1.5 py-0.5 rounded bg-red-500/20 border border-red-500/40 text-red-300 text-[0.55rem] font-extrabold uppercase">
                                Exact ID Match
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded border text-[0.6rem] font-mono font-extrabold ${
                                cmp.strongMatch
                                  ? 'bg-red-500/15 border-red-500/40 text-red-300'
                                  : cmp.matchPct >= 50
                                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                    : 'bg-white/5 border-white/10 text-gray-400'
                              }`}
                            >
                              {cmp.matchedFields.length > 0 ? `${cmp.matchPct}% profile` : 'No profile data'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Linked Accounts & Profile Comparison Table */}
                <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-2.5">
                  <span className="text-[0.65rem] font-extrabold uppercase text-white flex items-center gap-1.5">
                    <span>Linked Accounts &amp; Profile Comparison ({detail.members.length})</span>
                    <InfoHint
                      label="Profile Comparison info"
                      text="Side-by-side demographics and balances across cluster members. Highlighted pink values match another account in the cluster; click any username to pivot focus."
                    />
                  </span>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[0.62rem] min-w-[780px]">
                      <thead>
                        <tr className="border-b border-white/10 text-[0.55rem] uppercase text-gray-400">
                          <th className="py-2 pr-3">Account</th>
                          <th className="py-2 pr-3">Status / Score</th>
                          <th className="py-2 pr-3">Joined / Ref</th>
                          <th className="py-2 pr-3">Bal / Pend / Lvl</th>
                          <th className="py-2 pr-3">Age / Birth</th>
                          <th className="py-2 pr-3">Gender</th>
                          <th className="py-2 pr-3">Country / Post</th>
                          <th className="py-2 pr-3">Work / Edu</th>
                          <th className="py-2 pr-3">Income / HH</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {orderedMembers.map((m) => {
                          const mMeta = REVIEW_STATUS_META[m.reviewStatus] ?? REVIEW_STATUS_META.none;
                          const isFocusedRow = !isClusterMode && m.isFocusUser;
                          const hi = (field: string) =>
                            m.matchedDemographicFields.includes(field)
                              ? 'text-[#eb008b] font-bold'
                              : 'text-gray-300';
                          return (
                            <tr
                              key={m.id}
                              className={isFocusedRow ? 'bg-[#eb008b]/5' : 'hover:bg-white/[0.02]'}
                            >
                              <td className="py-2 pr-3 align-top">
                                <button
                                  type="button"
                                  onClick={() => selectCase(m.id)}
                                  className="font-extrabold text-white hover:text-[#00d4ff] text-left"
                                >
                                  {m.username} {isFocusedRow ? '★' : ''}
                                </button>
                                <span className="block text-[0.56rem] text-gray-500">{m.email}</span>
                                {m.matchTypes.length > 0 && (
                                  <span className="block text-[0.55rem] text-amber-300">
                                    {m.matchTypes.map(fmtShortReason).join(' + ')}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 pr-3 align-top">
                                <span className={`inline-block px-1.5 py-0.5 rounded border text-[0.5rem] font-extrabold uppercase ${mMeta.cls}`}>
                                  {mMeta.label}
                                </span>
                                <span className={`block font-mono font-extrabold mt-0.5 ${riskScoreColor(m.riskScore)}`}>
                                  Score {m.riskScore}
                                </span>
                                <span className="block text-[0.55rem] text-gray-500 uppercase">
                                  Onb: {m.onboardingCompleted ? 'Done' : 'Open'} ({m.profileCompletenessPct}%)
                                </span>
                              </td>
                              <td className="py-2 pr-3 align-top font-mono text-gray-300">
                                <span>{fmtDate(m.createdAt)}</span>
                                <span className="block text-[0.55rem] text-gray-500 font-sans">
                                  {m.referredByUsername ? `Ref: ${m.referredByUsername}` : 'No referrer'}
                                </span>
                                <span className="block text-[0.55rem] text-gray-500">{m.lastIpSubnet || '—'}</span>
                              </td>
                              <td className="py-2 pr-3 align-top font-mono text-gray-200 tabular-nums">
                                <span>P{m.balanceP}</span>
                                <span className={`block ${m.pendingPayoutP > 0 ? 'text-[#eb008b] font-bold' : 'text-gray-500'}`}>
                                  Pend: P{m.pendingPayoutP}
                                </span>
                                <span className="block text-gray-400">
                                  L{m.level} · {m.xp} XP
                                </span>
                              </td>
                              <td className={`py-2 pr-3 align-top font-mono ${hi('birthYear')}`}>
                                {m.demographics.birthYear ? `${m.demographics.age}y (${m.demographics.birthYear})` : '—'}
                              </td>
                              <td className={`py-2 pr-3 align-top ${hi('gender')}`}>
                                {m.demographics.gender || '—'}
                              </td>
                              <td className="py-2 pr-3 align-top">
                                <span className={hi('countryCode')}>{m.demographics.countryCode || '—'}</span>
                                <span className={`block font-mono ${hi('postalPrefix')}`}>
                                  {m.demographics.postalPrefix || '—'}
                                </span>
                              </td>
                              <td className="py-2 pr-3 align-top">
                                <span className={hi('employmentStatus')}>{m.demographics.employmentStatus || '—'}</span>
                                <span className={`block ${hi('educationLevel')}`}>{m.demographics.educationLevel || '—'}</span>
                              </td>
                              <td className="py-2 pr-3 align-top">
                                <span className={hi('householdIncomeBand')}>{m.demographics.householdIncomeBand || '—'}</span>
                                <span className={`block ${hi('householdSize')}`}>
                                  {m.demographics.householdSize ? `HH: ${m.demographics.householdSize}` : '—'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Financial Exposure */}
                <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-3">
                  <span className="text-[0.65rem] font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                    <Wallet size={13} />
                    <span>Financial Exposure</span>
                    <InfoHint
                      label="Financial Exposure info"
                      text="Combined wallet balances, pending/paid withdrawals, and earnings broken down by source across all accounts in this case."
                    />
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[0.62rem]">
                    <div className="bg-black/40 border border-white/10 rounded-lg p-2.5">
                      <span className="text-[0.55rem] uppercase text-gray-400 block">Total Balance</span>
                      <span className="text-sm font-extrabold font-mono text-white tabular-nums">
                        P{detail.financialExposure.totalBalanceP}
                      </span>
                    </div>
                    <div className="bg-black/40 border border-white/10 rounded-lg p-2.5">
                      <span className="text-[0.55rem] uppercase text-gray-400 block">Pending Payouts</span>
                      <span className="text-sm font-extrabold font-mono text-[#eb008b] tabular-nums">
                        P{detail.financialExposure.totalPendingPayoutP}
                      </span>
                    </div>
                    <div className="bg-black/40 border border-white/10 rounded-lg p-2.5">
                      <span className="text-[0.55rem] uppercase text-gray-400 block">Paid Out</span>
                      <span className="text-sm font-extrabold font-mono text-[#00ff88] tabular-nums">
                        P{detail.financialExposure.totalPaidPayoutP}
                      </span>
                    </div>
                    <div className="bg-black/40 border border-white/10 rounded-lg p-2.5">
                      <span className="text-[0.55rem] uppercase text-gray-400 block">Surveys / Ref</span>
                      <span className="text-sm font-extrabold font-mono text-amber-300 tabular-nums">
                        P{detail.financialExposure.earningsByType.surveysP} / P{detail.financialExposure.earningsByType.referralsP}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3 text-[0.6rem] font-mono text-gray-400">
                    <span>Arena net: P{detail.financialExposure.earningsByType.arenaP}</span>
                    <span>Perks: P{detail.financialExposure.earningsByType.perksP}</span>
                    <span>Levels: P{detail.financialExposure.earningsByType.levelRewardsP}</span>
                    <span>Admin adj: P{detail.financialExposure.earningsByType.adjustmentsP}</span>
                  </div>

                  {detail.financialExposure.payouts.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-white/10">
                      <span className="text-[0.58rem] uppercase font-bold text-gray-400 block">
                        Payout Requests ({detail.financialExposure.payouts.length})
                      </span>
                      {detail.financialExposure.payouts.map((p) => (
                        <div
                          key={p.id}
                          className="bg-black/40 border border-white/10 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[0.65rem]"
                        >
                          <div>
                            <strong className="text-white">{p.username}</strong> · {p.method} ·{' '}
                            <span className="font-mono font-bold text-[#00d4ff]">P{p.amount}</span> ·{' '}
                            <span className="uppercase text-gray-300">{p.status}</span>
                            <span className="block text-[0.58rem] text-gray-500">
                              {p.destinationMasked} · {fmtDate(p.createdAt)}
                            </span>
                          </div>
                          {(p.status === 'pending' || p.status === 'approved') && (
                            <div className="flex gap-1.5">
                              {p.status === 'pending' && (
                                <button
                                  type="button"
                                  disabled={payoutBusyId === p.id}
                                  onClick={() => handlePayoutDecision(p.id, 'approved')}
                                  className="px-2.5 py-1 rounded bg-[#00d4ff]/20 text-[#00d4ff] text-[0.58rem] font-extrabold uppercase"
                                >
                                  Approve
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={payoutBusyId === p.id}
                                onClick={() => handlePayoutDecision(p.id, 'paid')}
                                className="px-2.5 py-1 rounded bg-[#00ff88]/20 text-[#00ff88] text-[0.58rem] font-extrabold uppercase"
                              >
                                Paid
                              </button>
                              <button
                                type="button"
                                disabled={payoutBusyId === p.id}
                                onClick={() => handlePayoutDecision(p.id, 'rejected')}
                                className="px-2.5 py-1 rounded bg-red-500/20 text-red-300 text-[0.58rem] font-extrabold uppercase"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Fraud Signals */}
                <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[0.65rem] font-extrabold uppercase text-[#eb008b] flex items-center gap-1">
                      <span>Fraud Signals ({visibleSignals.length})</span>
                      <InfoHint
                        label="Fraud Signals info"
                        text="Discrete telemetry events emitted by auth, referral, profile, or velocity rules. Each signal shows its detector source and +scoreDelta added to risk score."
                      />
                    </span>
                    <label className="inline-flex items-center gap-1.5 text-[0.6rem] text-gray-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showResolvedSignals}
                        onChange={(e) => setShowResolvedSignals(e.target.checked)}
                        className="accent-[#eb008b]"
                      />
                      Show resolved
                    </label>
                  </div>
                  {visibleSignals.length === 0 ? (
                    <p className="text-[0.65rem] text-gray-500">No active signals.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                      {visibleSignals.map((sig) => (
                        <div
                          key={sig.id}
                          className={`rounded-lg px-3 py-2 border text-[0.62rem] flex flex-wrap justify-between gap-2 ${
                            sig.resolvedAt
                              ? 'bg-black/20 border-white/5 opacity-60'
                              : 'bg-black/40 border-white/10'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-white/10 text-[0.5rem] font-extrabold uppercase text-gray-200">
                                {sig.source}
                              </span>
                              <strong className="text-white">{sig.username}</strong>
                              <span className="text-amber-300 font-bold">{sig.signalCode}</span>
                            </div>
                            {Array.isArray(sig.details?.matchedFields) && (
                              <span className="block text-[0.58rem] text-gray-400">
                                Matched: {(sig.details.matchedFields as string[]).map((f) => FIELD_LABELS[f] || f).join(', ')}
                              </span>
                            )}
                          </div>
                          <div className="text-right font-mono shrink-0">
                            <span className="text-[#eb008b] font-extrabold">+{sig.scoreDelta}</span>
                            <span className="block text-[0.55rem] text-gray-500">
                              {fmtDate(sig.createdAt)}
                              {sig.resolvedAt ? ' · resolved' : ''}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Combined Chronological Timeline */}
                <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[0.65rem] font-extrabold uppercase text-white flex items-center gap-1.5">
                      <Clock size={13} className="text-[#00d4ff]" /> Combined Timeline ({visibleTimeline.length})
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <select
                        value={timelineMember}
                        onChange={(e) => setTimelineMember(e.target.value)}
                        className="bg-black/50 border border-white/15 rounded-lg px-2 py-1 text-[0.6rem] text-white outline-none"
                      >
                        <option value="all">All accounts</option>
                        {detail.members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.username}
                          </option>
                        ))}
                      </select>
                      <select
                        value={timelineCategory}
                        onChange={(e) => setTimelineCategory(e.target.value as TimelineCategory)}
                        className="bg-black/50 border border-white/15 rounded-lg px-2 py-1 text-[0.6rem] text-white outline-none"
                      >
                        <option value="all">All events</option>
                        <option value="auth">Auth</option>
                        <option value="profile">Profile</option>
                        <option value="referral">Referral</option>
                        <option value="payout">Payouts</option>
                        <option value="earning">Earnings</option>
                        <option value="staff">Staff Actions</option>
                      </select>
                    </div>
                  </div>

                  {visibleTimeline.length === 0 ? (
                    <p className="text-[0.65rem] text-gray-500">No events match these filters.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                      {visibleTimeline.map((ev) => (
                        <div
                          key={ev.id}
                          className="bg-black/30 border border-white/5 rounded-lg px-3 py-1.5 flex items-center justify-between gap-2 text-[0.62rem]"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-white/10 text-[0.5rem] uppercase font-bold text-gray-300">
                                {ev.category}
                              </span>
                              <strong className="text-white">{ev.username}</strong>
                              <span className="text-gray-200">{ev.label}</span>
                            </div>
                            {ev.detail && <span className="block text-[0.56rem] text-gray-500 truncate">{ev.detail}</span>}
                          </div>
                          <div className="text-right font-mono shrink-0">
                            {ev.riskDelta ? (
                              <span className="block text-[#eb008b] font-bold">+{ev.riskDelta} risk</span>
                            ) : ev.amountP != null ? (
                              <span className="block text-[#00ff88] font-bold">
                                {ev.amountP >= 0 ? `+P${ev.amountP}` : `-P${Math.abs(ev.amountP)}`}
                              </span>
                            ) : null}
                            <span className="block text-[0.55rem] text-gray-500">{fmtDate(ev.createdAt)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
