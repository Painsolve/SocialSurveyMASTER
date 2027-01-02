import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Ban,
  Bell,
  BellOff,
  Check,
  Copy,
  Flame,
  Link2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldAlert,
  UserMinus,
  UserPlus,
  Users,
  Vault,
  X,
} from 'lucide-react';
import { dataService } from '../services/dataService';
import DisplayWrapper from './DisplayWrapper';
import type {
  FeatureSettings,
  FriendInviteLink,
  FriendPeerSummary,
  FriendStreakItem,
  FriendVaultLimits,
  FriendVaultView,
} from '../types';

interface FriendsAndVaultsPanelProps {
  currencySymbol: string;
  canOpenProfiles: boolean;
  onOpenProfile?: (username: string) => void;
  displaySettings?: Record<string, FeatureSettings>;
}

function formatCountdown(targetIso: string | null): string {
  if (!targetIso) return '—';
  const diff = new Date(targetIso).getTime() - Date.now();
  if (diff <= 0) return 'Settling soon';
  const d = Math.floor(diff / 86400_000);
  const h = Math.floor((diff % 86400_000) / 3600_000);
  const m = Math.floor((diff % 3600_000) / 60_000);
  if (d > 0) return `${d}d ${h}h`;
  return `${h}h ${m}m`;
}

export default function FriendsAndVaultsPanel({
  currencySymbol,
  canOpenProfiles,
  onOpenProfile,
  displaySettings,
}: FriendsAndVaultsPanelProps) {
  const vaultGate = displaySettings?.['feature.friend_vaults'];
  const streakGate = displaySettings?.['feature.friend_streaks'];
  const nudgesGate = displaySettings?.['feature.nudges'];

  const isVaultHidden = vaultGate?.type === 'hidden';
  const isStreakHidden = streakGate?.type === 'hidden';
  const isNudgesHidden = nudgesGate?.type === 'hidden' || nudgesGate?.type === 'disabled';
  const [friends, setFriends] = useState<FriendPeerSummary[]>([]);
  const [incoming, setIncoming] = useState<FriendPeerSummary[]>([]);
  const [outgoing, setOutgoing] = useState<FriendPeerSummary[]>([]);
  const [blocked, setBlocked] = useState<FriendPeerSummary[]>([]);
  const [inviteLinks, setInviteLinks] = useState<FriendInviteLink[]>([]);
  const [streaks, setStreaks] = useState<FriendStreakItem[]>([]);
  const [vaults, setVaults] = useState<FriendVaultView[]>([]);
  const [vaultInvites, setVaultInvites] = useState<FriendVaultView[]>([]);
  const [vaultLimits, setVaultLimits] = useState<FriendVaultLimits | null>(null);
  const [vaultWindow, setVaultWindow] = useState<{
    nextResetIso: string;
    timezone: string;
    settlementDayLabel?: string;
  } | null>(null);
  const [nudgesEnabled, setNudgesEnabled] = useState(true);
  const [loading, setLoading] = useState(false);

  const [addInput, setAddInput] = useState('');
  const [vaultName, setVaultName] = useState('');
  const [inviteFriendByVault, setInviteFriendByVault] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [vaultFeedback, setVaultFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [confirmArchiveVaultId, setConfirmArchiveVaultId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [fr, st, va, nu] = await Promise.all([
        dataService.getFriends(),
        !isStreakHidden && streakGate?.type !== 'disabled'
          ? dataService.getFriendStreaks().catch(() => ({ streaks: [] }))
          : Promise.resolve({ streaks: [] }),
        !isVaultHidden && vaultGate?.type !== 'disabled'
          ? dataService.getFriendVaults().catch(() => null)
          : Promise.resolve(null),
        !isNudgesHidden
          ? dataService.getNudges().catch(() => ({ enabled: false, nudgesEnabled: false, snoozeHoursDefault: 24, nudges: [] }))
          : Promise.resolve({ enabled: false, nudgesEnabled: false, snoozeHoursDefault: 24, nudges: [] }),
      ]);
      setFriends(fr.friends);
      setIncoming(fr.incomingRequests);
      setOutgoing(fr.outgoingRequests);
      setBlocked(fr.blocked);
      setInviteLinks(fr.inviteLinks);
      setStreaks(st.streaks);
      if (va) {
        setVaults(va.vaults);
        setVaultInvites(va.pendingInvites);
        setVaultLimits(va.limits ?? null);
        setVaultWindow({
          nextResetIso: va.window.nextResetIso,
          timezone: va.window.timezone,
          settlementDayLabel: va.window.settlementDayLabel,
        });
      } else {
        setVaults([]);
        setVaultInvites([]);
        setVaultLimits(null);
        setVaultWindow(null);
      }
      setNudgesEnabled(nu.nudgesEnabled);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Unable to load friends.' });
    } finally {
      setLoading(false);
    }
  }, [isStreakHidden, streakGate?.type, isVaultHidden, vaultGate?.type, isNudgesHidden]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleAction = async (fn: () => Promise<unknown>, successText: string) => {
    setFeedback(null);
    setVaultFeedback(null);
    try {
      await fn();
      setFeedback({ kind: 'success', text: successText });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Action failed.' });
    }
  };

  const handleVaultAction = async (fn: () => Promise<unknown>, successText: string) => {
    setFeedback(null);
    setVaultFeedback(null);
    try {
      await fn();
      setVaultFeedback({ kind: 'success', text: successText });
      await loadAll();
    } catch (err) {
      setVaultFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Vault action failed.' });
    }
  };

  const renderPeerName = (username: string, publicProfileEnabled: boolean) => {
    if (canOpenProfiles && publicProfileEnabled && onOpenProfile) {
      return (
        <button
          type="button"
          onClick={() => onOpenProfile(username)}
          className="font-bold text-white hover:text-[#00d4ff] transition-colors"
        >
          @{username}
        </button>
      );
    }
    return (
      <span className="font-bold text-gray-200 inline-flex items-center gap-1" title="Private profile">
        @{username}
        {!publicProfileEnabled && <Lock size={10} className="text-gray-500" />}
      </span>
    );
  };

  const handleSendAdd = async () => {
    const val = addInput.trim();
    if (!val) return;
    const isCode = /^FR-[A-Z0-9]{6,12}$/i.test(val);
    await handleAction(
      () => dataService.sendFriendRequest(isCode ? { inviteCode: val } : { username: val }),
      isCode ? 'Invite code sent!' : 'Friend request sent!'
    );
    setAddInput('');
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      // Fallback ignored inside restricted iframes
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-2">
          <Users size={15} className="text-[#00d4ff]" />
          <span>Friends, Streaks &amp; Vaults</span>
        </div>
        <div className="flex items-center gap-2">
          {!isNudgesHidden && (
            <button
              type="button"
              onClick={() =>
                void handleAction(
                  () => dataService.updateNudgePreferences(!nudgesEnabled),
                  !nudgesEnabled ? 'Reminders turned on.' : 'Reminders turned off.'
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[0.65rem] font-bold text-gray-300"
            >
              {nudgesEnabled ? <Bell size={12} className="text-[#00ff88]" /> : <BellOff size={12} />}
              <span>{nudgesEnabled ? 'Reminders On' : 'Reminders Off'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300"
            title="Refresh"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            feedback.kind === 'success'
              ? 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Add Friend + Invite Link */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-xl bg-black/40 border border-white/10 p-3.5 space-y-2.5">
          <div className="text-[0.68rem] font-extrabold uppercase text-gray-300 inline-flex items-center gap-1.5">
            <UserPlus size={13} className="text-[#00d4ff]" />
            <span>Add Friend</span>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleSendAdd()}
              placeholder="Username or FR-XXXX invite code"
              className="flex-1 min-w-0 bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/60"
            />
            <button
              type="button"
              onClick={() => void handleSendAdd()}
              className="px-3 py-1.5 rounded-lg bg-[#00d4ff] hover:bg-[#5ce1ff] text-black text-xs font-extrabold uppercase shrink-0"
            >
              Send
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-black/40 border border-white/10 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.68rem] font-extrabold uppercase text-gray-300 inline-flex items-center gap-1.5">
              <Link2 size={13} className="text-[#eb008b]" />
              <span>Your Invite Code</span>
            </span>
            <button
              type="button"
              onClick={() =>
                void handleAction(() => dataService.createFriendInviteLink(), 'New invite code created.')
              }
              className="text-[0.65rem] font-bold text-[#ff9ad7] hover:text-white"
            >
              {inviteLinks.length > 0 ? 'Rotate' : 'Generate'}
            </button>
          </div>
          {inviteLinks.length === 0 ? (
            <p className="text-[0.7rem] text-gray-400">Generate a shareable code so friends can link up fast.</p>
          ) : (
            <div className="flex items-center justify-between gap-2 bg-[#0d0d14] border border-white/10 rounded-lg px-2.5 py-1.5">
              <span className="font-mono text-xs text-white font-bold">{inviteLinks[0].code}</span>
              <div className="flex items-center gap-2 text-[0.62rem] text-gray-400">
                <span>
                  {inviteLinks[0].usesCount}/{inviteLinks[0].maxUses} used
                </span>
                <button
                  type="button"
                  onClick={() => void copyCode(inviteLinks[0].code)}
                  className="text-[#00d4ff] hover:text-white inline-flex items-center gap-1"
                >
                  {copiedCode === inviteLinks[0].code ? <Check size={11} /> : <Copy size={11} />}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Friend Vaults */}
      {!isVaultHidden && (
        <DisplayWrapper settings={vaultGate}>
          <div className="rounded-xl bg-black/40 border border-[#eb008b]/25 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Vault size={15} className="text-[#eb008b]" />
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">Friend Vaults</h4>
            {vaultLimits && vaultLimits.maxTotalVaultMemberships > 0 && (
              <span
                className={`text-[0.6rem] font-mono px-1.5 py-0.5 rounded border ${
                  vaultLimits.activeVaultsCount >= vaultLimits.maxTotalVaultMemberships
                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                    : 'bg-white/5 border-white/10 text-gray-300'
                }`}
              >
                {vaultLimits.activeVaultsCount}/{vaultLimits.maxTotalVaultMemberships} active
              </span>
            )}
            {vaultWindow && (
              <span className="text-[0.65rem] text-gray-400">
                Unlocks in <strong className="text-[#00ff88]">{formatCountdown(vaultWindow.nextResetIso)}</strong>
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={vaultName}
              onChange={(e) => setVaultName(e.target.value)}
              placeholder="New vault name"
              maxLength={48}
              className="w-36 sm:w-44 bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1 text-xs text-white outline-none"
            />
            <button
              type="button"
              onClick={() => {
                if (!vaultName.trim()) return;
                void handleVaultAction(() => dataService.createFriendVault(vaultName.trim()), 'Friend Vault created.');
                setVaultName('');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#eb008b] hover:bg-[#ff2ea8] text-white text-[0.65rem] font-extrabold uppercase"
            >
              <Plus size={12} />
              Create
            </button>
          </div>
        </div>

        {vaultFeedback && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
              vaultFeedback.kind === 'success'
                ? 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-200 font-semibold'
            }`}
          >
            {vaultFeedback.kind === 'error' && <ShieldAlert size={14} className="shrink-0 text-rose-300" />}
            <span>{vaultFeedback.text}</span>
          </div>
        )}

        {vaultInvites.map((inv) => {
          const atTotalCap = Boolean(
            vaultLimits &&
              vaultLimits.maxTotalVaultMemberships > 0 &&
              vaultLimits.activeVaultsCount >= vaultLimits.maxTotalVaultMemberships
          );
          const sharedBlocker =
            vaultLimits && !vaultLimits.allowMultipleVaultsTogether
              ? inv.members
                  .filter((m) => m.status === 'active')
                  .find((m) => {
                    const sharedCnt = vaults.filter(
                      (av) =>
                        av.id !== inv.id &&
                        av.members.some((am) => am.status === 'active' && am.userId === m.userId)
                    ).length;
                    return sharedCnt >= Math.max(1, vaultLimits.maxSharedVaultsPerPair || 1);
                  })
              : undefined;
          return (
            <div
              key={inv.id}
              className="rounded-lg bg-[#eb008b]/10 border border-[#eb008b]/35 px-3 py-2 space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-white">
                  Invited to vault <strong>{inv.name}</strong> ({inv.activeCount}/{inv.maxMembers} members)
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleVaultAction(() => dataService.acceptVaultInvite(inv.id), 'Joined vault!')}
                    className="px-2.5 py-1 rounded-lg bg-[#00ff88] text-black text-[0.65rem] font-extrabold uppercase"
                  >
                    Join
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleVaultAction(() => dataService.leaveFriendVault(inv.id), 'Invite declined.')}
                    className="px-2.5 py-1 rounded-lg bg-white/10 text-gray-300 text-[0.65rem] font-bold uppercase"
                  >
                    Decline
                  </button>
                </div>
              </div>
              {(atTotalCap || sharedBlocker) && (
                <div className="text-[0.65rem] text-amber-200 flex items-center gap-1.5">
                  <ShieldAlert size={12} className="shrink-0" />
                  <span>
                    {atTotalCap
                      ? `Vault limit reached (${vaultLimits!.activeVaultsCount}/${vaultLimits!.maxTotalVaultMemberships} active). Leave a vault before joining.`
                      : `You already share the maximum ${vaultLimits!.maxSharedVaultsPerPair} active vault with @${sharedBlocker!.username}.`}
                  </span>
                </div>
              )}
            </div>
          );
        })}

        {vaults.length === 0 ? (
          <p className="text-xs text-gray-400">
            {(() => {
              const minExtra = Math.max(1, (vaultLimits?.minMembers ?? 2) - 1);
              const maxExtra = Math.max(minExtra, (vaultLimits?.maxMembers ?? 4) - 1);
              const rangeLabel = minExtra === maxExtra ? `${minExtra}` : `${minExtra}–${maxExtra}`;
              return `Create a vault with ${rangeLabel} friend${maxExtra === 1 ? '' : 's'} to unlock weekly bonus payouts together every ${vaultWindow?.settlementDayLabel ?? 'week'}.`;
            })()}
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {vaults.map((v) => {
              const availableFriends = friends.filter(
                (f) => !v.members.some((m) => m.userId === f.userId)
              );
              const selectedInvite = inviteFriendByVault[v.id] ?? '';
              return (
                <div key={v.id} className="rounded-xl bg-[#0d0d14]/80 border border-white/10 p-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-extrabold text-white flex items-center gap-2">
                        <span>{v.name}</span>
                        <span className="text-[0.6rem] text-[#00ff88] font-mono">
                          {v.currentStreakWeeks}w streak
                        </span>
                      </div>
                      <div className="text-[0.65rem] text-gray-400">
                        {v.activeCount}/{v.maxMembers} friends · {currencySymbol}
                        {v.projectedBonusPerMemberP} + {v.projectedBonusPerMemberXp} XP
                        {v.boostPctReward > 0 ? ` + ${v.boostPctReward}% boost` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (v.isOwner) {
                          setConfirmArchiveVaultId((cur) => (cur === v.id ? null : v.id));
                        } else {
                          void handleVaultAction(() => dataService.leaveFriendVault(v.id), 'Left vault.');
                        }
                      }}
                      className="p-1 rounded bg-white/5 hover:bg-rose-500/20 text-gray-400 hover:text-rose-200"
                      title={v.isOwner ? 'Archive vault' : 'Leave vault'}
                      aria-label={v.isOwner ? 'Archive vault' : 'Leave vault'}
                    >
                      {v.isOwner ? <Archive size={12} /> : <LogOut size={12} />}
                    </button>
                  </div>

                  {v.isOwner && confirmArchiveVaultId === v.id && (
                    <div className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[0.68rem]">
                      <span className="text-rose-100">
                        Archive <strong>{v.name}</strong>? All members will be removed.
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmArchiveVaultId(null)}
                          className="px-2 py-1 rounded bg-white/10 hover:bg-white/15 text-gray-200 font-bold"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmArchiveVaultId(null);
                            void handleVaultAction(() => dataService.leaveFriendVault(v.id), 'Vault archived.');
                          }}
                          className="px-2 py-1 rounded bg-rose-500 hover:bg-rose-400 text-white font-extrabold uppercase"
                        >
                          Archive
                        </button>
                      </div>
                    </div>
                  )}

                  {v.vaultStatus === 'paused_eligibility' && (
                    <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-[0.65rem] text-amber-200 flex items-center gap-1.5">
                      <ShieldAlert size={12} />
                      <span>
                        Paused — eligibility check required before {vaultWindow?.settlementDayLabel ?? 'scheduled'} unlock.
                      </span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {v.members.map((m) => {
                      const pct = Math.min(100, Math.round((m.surveysCompleted / Math.max(1, m.targetSurveys)) * 100));
                      return (
                        <div key={m.userId} className="space-y-1">
                          <div className="flex items-center justify-between text-[0.68rem]">
                            <div className="flex items-center gap-1.5">
                              {renderPeerName(m.username, m.publicProfileEnabled)}
                              {m.status === 'invited' && (
                                <span className="text-[0.58rem] text-amber-300">(Invited)</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 font-mono text-[0.65rem] text-gray-300">
                              <span>
                                {m.surveysCompleted}/{m.targetSurveys} surveys
                              </span>
                              {v.isOwner && m.role !== 'owner' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleVaultAction(
                                      () => dataService.kickVaultMember(v.id, m.userId),
                                      'Member removed.'
                                    )
                                  }
                                  className="text-gray-500 hover:text-rose-300"
                                  title="Remove member"
                                >
                                  <X size={11} />
                                </button>
                              )}
                            </div>
                          </div>
                          {m.status === 'active' && (
                            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                              <div
                                className={`h-full transition-all ${pct >= 100 ? 'bg-[#00ff88]' : 'bg-[#00d4ff]'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {v.isOwner && v.members.length < v.maxMembers && availableFriends.length > 0 && (
                    <div className="flex gap-1.5 pt-1">
                      <select
                        value={selectedInvite}
                        onChange={(e) =>
                          setInviteFriendByVault((prev) => ({ ...prev, [v.id]: e.target.value }))
                        }
                        className="flex-1 bg-black/50 border border-white/15 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none"
                      >
                        <option value="">Invite friend...</option>
                        {availableFriends.map((f) => (
                          <option key={f.userId} value={f.userId}>
                            @{f.username}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedInvite}
                        onClick={() => {
                          if (!selectedInvite) return;
                          void handleVaultAction(
                            () => dataService.inviteFriendToVault(v.id, selectedInvite),
                            'Vault invite sent!'
                          );
                          setInviteFriendByVault((prev) => ({ ...prev, [v.id]: '' }));
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#00d4ff] text-black text-[0.65rem] font-extrabold uppercase disabled:opacity-40"
                      >
                        Invite
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
          </div>
        </DisplayWrapper>
      )}

      {/* Two-Way Referral Streaks */}
      {!isStreakHidden && streaks.length > 0 && (
        <DisplayWrapper settings={streakGate}>
          <div className="rounded-xl bg-black/40 border border-white/10 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2">
              <Flame size={15} className="text-amber-400" />
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Two-Way Referral Streaks
              </h4>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {streaks.map((s) => (
                <div key={s.friendshipId} className="rounded-lg bg-[#0d0d14]/80 border border-white/10 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    {renderPeerName(s.partnerUsername, s.partnerPublicProfileEnabled)}
                    <span className="font-mono text-[0.65rem] text-amber-300">{s.pairStreakWeeks}w streak</span>
                  </div>
                  <div className="flex items-center justify-between text-[0.66rem] text-gray-400">
                    <span>
                      You: {s.mySurveys}/{s.targetSurveys} · Friend: {s.partnerSurveys}/{s.targetSurveys}
                    </span>
                    <span className="text-[#00ff88] font-mono">
                      {currencySymbol}
                      {s.projectedBonusPerUserP} each
                    </span>
                  </div>
                  <div
                    className={`text-[0.63rem] ${
                      s.eligibilityStatus === 'eligible'
                        ? 'text-[#00ff88]'
                        : s.eligibilityStatus === 'paused_eligibility'
                          ? 'text-amber-300'
                          : 'text-gray-400'
                    }`}
                  >
                    {s.statusLabel}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </DisplayWrapper>
      )}

      {/* Pending Requests & Accepted Friends */}
      {incoming.length > 0 && (
        <div className="rounded-xl bg-black/40 border border-[#00d4ff]/25 p-3.5 space-y-2">
          <div className="text-[0.68rem] font-extrabold uppercase text-[#00d4ff]">
            Incoming Requests ({incoming.length})
          </div>
          {incoming.map((r) => (
            <div key={r.friendshipId} className="flex items-center justify-between gap-2 text-xs">
              {renderPeerName(r.username, r.publicProfileEnabled)}
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void handleAction(() => dataService.acceptFriendRequest(r.friendshipId), 'Friend added!')
                  }
                  className="px-2.5 py-1 rounded bg-[#00ff88] text-black text-[0.62rem] font-extrabold uppercase"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleAction(() => dataService.declineFriendRequest(r.friendshipId), 'Request declined.')
                  }
                  className="px-2.5 py-1 rounded bg-white/10 text-gray-300 text-[0.62rem] font-bold uppercase"
                >
                  Decline
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl bg-black/40 border border-white/10 p-3.5 space-y-2.5">
        <div className="text-[0.68rem] font-extrabold uppercase text-gray-300">
          Your Friends ({friends.length})
        </div>
        {friends.length === 0 ? (
          <p className="text-xs text-gray-400">No friends linked yet. Add a friend above to start streaks or vaults.</p>
        ) : (
          <div className="divide-y divide-white/5">
            {friends.map((f) => (
              <div key={f.friendshipId} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {renderPeerName(f.username, f.publicProfileEnabled)}
                  {f.isReferralLinked && (
                    <span className="text-[0.58rem] text-[#00ff88] font-bold uppercase">Referral</span>
                  )}
                  {f.featuredBadgeTitle && (
                    <span className="text-[0.58rem] text-[#ff9ad7]">{f.featuredBadgeTitle}</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void handleAction(() => dataService.removeFriend(f.friendshipId), 'Friend removed.')
                    }
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-400 hover:text-white"
                    title="Remove friend"
                  >
                    <UserMinus size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleAction(() => dataService.blockFriend(f.friendshipId), 'Member blocked.')
                    }
                    className="p-1 rounded bg-white/5 hover:bg-rose-500/20 text-gray-400 hover:text-rose-300"
                    title="Block member"
                  >
                    <Ban size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {outgoing.length > 0 && (
          <div className="pt-2 border-t border-white/5 text-[0.66rem] text-gray-400">
            Sent pending: {outgoing.map((o) => `@${o.username}`).join(', ')}
          </div>
        )}

        {blocked.length > 0 && (
          <div className="pt-2 border-t border-white/5 space-y-1.5">
            <div className="text-[0.62rem] font-bold uppercase text-gray-500">Blocked ({blocked.length})</div>
            {blocked.map((b) => (
              <div key={b.friendshipId} className="flex items-center justify-between text-[0.68rem] text-gray-400">
                <span>@{b.username}</span>
                <button
                  type="button"
                  onClick={() =>
                    void handleAction(() => dataService.unblockFriend(b.friendshipId), 'Member unblocked.')
                  }
                  className="text-[#00d4ff] hover:text-white font-bold"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
