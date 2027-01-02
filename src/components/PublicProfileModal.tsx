import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Award, Calendar, CheckCircle2, Clock, Flag, Lock, Sparkles, Trophy, UserCheck, UserPlus, X } from 'lucide-react';
import { dataService } from '../services/dataService';
import type { BadgeTier, PublicProfile } from '../types';

type ProfileReportReason =
  | 'inappropriate_bio'
  | 'impersonation'
  | 'spam_scam'
  | 'harassment'
  | 'other';

const REPORT_REASON_OPTIONS: Array<{ value: ProfileReportReason; label: string }> = [
  { value: 'inappropriate_bio', label: 'Inappropriate bio' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'spam_scam', label: 'Spam or scam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'other', label: 'Other' },
];

interface PublicProfileModalProps {
  username: string | null;
  onClose: () => void;
  friendsEnabled?: boolean;
}

const TIER_STYLES: Record<BadgeTier, { border: string; bg: string; label: string }> = {
  bronze: {
    border: 'border-amber-600/45',
    bg: 'bg-amber-900/20 text-amber-200',
    label: 'Bronze',
  },
  silver: {
    border: 'border-slate-300/40',
    bg: 'bg-slate-400/15 text-slate-100',
    label: 'Silver',
  },
  gold: {
    border: 'border-yellow-400/50',
    bg: 'bg-yellow-500/15 text-yellow-200',
    label: 'Gold',
  },
  mythic: {
    border: 'border-[#eb008b]/55',
    bg: 'bg-[#eb008b]/20 text-[#ff9ad7]',
    label: 'Mythic',
  },
};

function formatMemberSince(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Member';
  return dt.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}

export default function PublicProfileModal({
  username,
  onClose,
  friendsEnabled = true,
}: PublicProfileModalProps) {
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ProfileReportReason>('inappropriate_bio');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [friendStatus, setFriendStatus] = useState<
    'idle' | 'none' | 'friends' | 'outgoing' | 'incoming' | 'blocked' | 'hidden'
  >('idle');
  const [incomingFriendshipId, setIncomingFriendshipId] = useState<string | null>(null);
  const [friendBusy, setFriendBusy] = useState(false);
  const [friendFeedback, setFriendFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!username) {
      setProfile(null);
      setUnavailable(null);
      setReportOpen(false);
      setReportFeedback(null);
      setReportDetails('');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setUnavailable(null);
    setProfile(null);
    setReportOpen(false);
    setReportFeedback(null);
    setReportDetails('');
    setReportReason('inappropriate_bio');
    setFriendStatus(friendsEnabled ? 'idle' : 'hidden');
    setIncomingFriendshipId(null);
    setFriendFeedback(null);

    dataService
      .getPublicProfile(username)
      .then((res) => {
        if (!cancelled) {
          setProfile(res.profile);
          if (!res.profile.isCurrentUser && friendsEnabled) {
            const targetName = res.profile.username.toLowerCase();
            dataService
              .getFriends()
              .then((fr) => {
                if (cancelled) return;
                if (fr.friends.some((f) => f.username.toLowerCase() === targetName)) {
                  setFriendStatus('friends');
                } else if (fr.outgoingRequests.some((f) => f.username.toLowerCase() === targetName)) {
                  setFriendStatus('outgoing');
                } else {
                  const inc = fr.incomingRequests.find((f) => f.username.toLowerCase() === targetName);
                  if (inc) {
                    setFriendStatus('incoming');
                    setIncomingFriendshipId(inc.friendshipId);
                  } else if (fr.blocked.some((f) => f.username.toLowerCase() === targetName)) {
                    setFriendStatus('blocked');
                  } else {
                    setFriendStatus('none');
                  }
                }
              })
              .catch(() => {
                if (!cancelled) setFriendStatus('hidden');
              });
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUnavailable(
            `We couldn't find a public profile for @${username} — it may be set to private or no longer exist.`
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [username, friendsEnabled]);

  const handleSendFriendRequest = async () => {
    if (!profile || friendBusy) return;
    setFriendBusy(true);
    setFriendFeedback(null);
    try {
      const res = await dataService.sendFriendRequest({ username: profile.username });
      if (res.status === 'accepted') {
        setFriendStatus('friends');
        setFriendFeedback({ kind: 'success', text: `You're now friends with @${profile.username}!` });
      } else {
        setFriendStatus('outgoing');
        setFriendFeedback({ kind: 'success', text: `Friend request sent to @${profile.username}.` });
      }
    } catch (err) {
      setFriendFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to send friend request right now.',
      });
    } finally {
      setFriendBusy(false);
    }
  };

  const handleAcceptFriendRequest = async () => {
    if (!profile || !incomingFriendshipId || friendBusy) return;
    setFriendBusy(true);
    setFriendFeedback(null);
    try {
      await dataService.acceptFriendRequest(incomingFriendshipId);
      setFriendStatus('friends');
      setIncomingFriendshipId(null);
      setFriendFeedback({ kind: 'success', text: `You're now friends with @${profile.username}!` });
    } catch (err) {
      setFriendFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to accept friend request right now.',
      });
    } finally {
      setFriendBusy(false);
    }
  };

  const handleSubmitReport = async () => {
    if (!profile || reportSubmitting) return;
    setReportSubmitting(true);
    setReportFeedback(null);
    try {
      const res = await dataService.reportPublicProfile(
        profile.username,
        reportReason,
        reportDetails.trim()
      );
      setReportOpen(false);
      setReportDetails('');
      setReportFeedback({
        kind: 'success',
        text: res.alreadyOpen
          ? 'You already have an open report for this profile. Our team will review it.'
          : 'Thanks — your report has been submitted for moderator review.',
      });
    } catch (err) {
      setReportFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit report right now.',
      });
    } finally {
      setReportSubmitting(false);
    }
  };

  useEffect(() => {
    if (!username) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [username, onClose]);

  if (!username || typeof document === 'undefined') return null;

  const featuredBadge =
    profile?.featuredBadgeKey
      ? profile.badges.find((b) => b.badgeKey === profile.featuredBadgeKey) ?? null
      : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Public profile for ${username}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[85vh] overflow-y-auto glass-card-purple rounded-2xl border border-white/15 p-5 sm:p-6 space-y-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#00d4ff] via-[#b500ff] to-[#eb008b] p-[2px] shrink-0">
              <div className="w-full h-full rounded-[14px] bg-[#0a0812] flex flex-col items-center justify-center">
                <span className="text-[0.52rem] font-extrabold uppercase text-[#00d4ff] leading-none">
                  LVL
                </span>
                <span className="text-lg font-extrabold tabular-nums text-white leading-tight">
                  {profile?.level ?? '—'}
                </span>
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-white truncate">@{profile?.username ?? username}</h2>
                {profile?.topPercentileLabel && (
                  <span className="px-2 py-0.5 rounded-md bg-[#00ff88]/15 border border-[#00ff88]/35 text-[#00ff88] text-[0.62rem] font-extrabold uppercase">
                    {profile.topPercentileLabel}
                  </span>
                )}
              </div>
              {profile && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400 mt-0.5">
                  <span className="text-[#e9b5ff] font-semibold">{profile.rankTitle}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar size={11} />
                    Joined {formatMemberSince(profile.memberSince)}
                  </span>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-gray-300 hover:text-white transition-colors shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {loading ? (
          <div className="space-y-3">
            <div className="h-16 rounded-xl bg-white/5 animate-pulse" />
            <div className="h-28 rounded-xl bg-white/5 animate-pulse" />
          </div>
        ) : unavailable ? (
          <div className="rounded-xl bg-black/40 border border-white/10 p-6 text-center space-y-2">
            <Lock size={24} className="text-gray-400 mx-auto" />
            <p className="text-sm font-bold text-white">Profile unavailable</p>
            <p className="text-xs text-gray-400 leading-relaxed max-w-sm mx-auto">{unavailable}</p>
          </div>
        ) : profile ? (
          <>
            {!profile.publicProfileEnabled && profile.isCurrentUser && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
                <Lock size={14} className="shrink-0" />
                <span>Your profile is currently hidden from other members (visible only to you).</span>
              </div>
            )}

            {featuredBadge && (
              <div
                className={`rounded-xl border p-3 flex items-center gap-3 ${TIER_STYLES[featuredBadge.tier].border} ${TIER_STYLES[featuredBadge.tier].bg}`}
              >
                <Sparkles size={18} className="shrink-0" />
                <div className="min-w-0">
                  <span className="text-[0.58rem] font-extrabold uppercase tracking-wider opacity-80 block">
                    Featured Badge · {TIER_STYLES[featuredBadge.tier].label}
                  </span>
                  <p className="text-sm font-extrabold text-white truncate">{featuredBadge.title}</p>
                </div>
              </div>
            )}

            {profile.bio && (
              <div className="rounded-xl bg-black/35 border border-white/10 p-3">
                <p className="text-xs text-gray-200 leading-relaxed">{profile.bio}</p>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl bg-black/40 border border-white/10 p-3 text-center">
                <span className="text-[0.58rem] font-bold uppercase text-gray-400 block">Surveys</span>
                <span className="text-base font-extrabold tabular-nums text-[#00ff88]">
                  {profile.stats.cleanSurveysCompleted.toLocaleString()}
                </span>
              </div>
              <div className="rounded-xl bg-black/40 border border-white/10 p-3 text-center">
                <span className="text-[0.58rem] font-bold uppercase text-gray-400 block">Hosted Polls</span>
                <span className="text-base font-extrabold tabular-nums text-[#00d4ff]">
                  {profile.stats.communitySurveysHosted.toLocaleString()}
                </span>
              </div>
              <div className="rounded-xl bg-black/40 border border-white/10 p-3 text-center">
                <span className="text-[0.58rem] font-bold uppercase text-gray-400 block">Podiums</span>
                <span className="text-base font-extrabold tabular-nums text-amber-300">
                  {profile.stats.podiumFinishes.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                  <Award size={14} className="text-[#eb008b]" />
                  Earned Badges ({profile.badges.length})
                </h3>
              </div>

              {profile.badges.length === 0 ? (
                <div className="rounded-xl bg-black/35 border border-white/10 p-4 text-center text-xs text-gray-400">
                  No public badges earned yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {profile.badges.map((badge) => {
                    const st = TIER_STYLES[badge.tier] ?? TIER_STYLES.bronze;
                    return (
                      <div
                        key={badge.badgeKey}
                        className={`rounded-xl border p-3 space-y-1 ${st.border} bg-black/40`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-white flex items-center gap-1.5 truncate">
                            {badge.sourceType === 'podium' ? (
                              <Trophy size={12} className="text-amber-300 shrink-0" />
                            ) : (
                              <CheckCircle2 size={12} className="text-[#00ff88] shrink-0" />
                            )}
                            {badge.title}
                          </span>
                          <span className={`text-[0.55rem] font-extrabold uppercase px-1.5 py-0.5 rounded ${st.bg}`}>
                            {st.label}
                          </span>
                        </div>
                        <p className="text-[0.68rem] text-gray-400 leading-snug">{badge.description}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {!profile.isCurrentUser && (
              <div className="pt-3 border-t border-white/10 space-y-2.5">
                {friendFeedback && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      friendFeedback.kind === 'success'
                        ? 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    }`}
                  >
                    {friendFeedback.text}
                  </div>
                )}

                {reportFeedback && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      reportFeedback.kind === 'success'
                        ? 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    }`}
                  >
                    {reportFeedback.text}
                  </div>
                )}

                {!reportOpen ? (
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      {friendStatus === 'none' && (
                        <button
                          type="button"
                          disabled={friendBusy}
                          onClick={() => void handleSendFriendRequest()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00d4ff] hover:bg-[#5ce1ff] text-black text-xs font-extrabold uppercase disabled:opacity-50 transition-colors"
                        >
                          <UserPlus size={13} />
                          {friendBusy ? 'Sending...' : 'Add Friend'}
                        </button>
                      )}
                      {friendStatus === 'incoming' && (
                        <button
                          type="button"
                          disabled={friendBusy}
                          onClick={() => void handleAcceptFriendRequest()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00ff88] hover:bg-[#33ff9f] text-black text-xs font-extrabold uppercase disabled:opacity-50 transition-colors"
                        >
                          <UserCheck size={13} />
                          {friendBusy ? 'Accepting...' : 'Accept Request'}
                        </button>
                      )}
                      {friendStatus === 'outgoing' && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-bold text-gray-300">
                          <Clock size={13} className="text-amber-300" />
                          Request Sent
                        </span>
                      )}
                      {friendStatus === 'friends' && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00ff88]/10 border border-[#00ff88]/30 text-xs font-bold text-[#00ff88]">
                          <UserCheck size={13} />
                          Friends
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReportFeedback(null);
                        setReportOpen(true);
                      }}
                      aria-label="Report profile"
                      title="Report profile"
                      className="inline-flex items-center justify-center p-2 rounded-lg text-gray-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                    >
                      <Flag size={14} />
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl bg-black/45 border border-rose-500/25 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-rose-200 flex items-center gap-1.5">
                        <Flag size={12} />
                        Report @{profile.username}
                      </span>
                      <button
                        type="button"
                        onClick={() => setReportOpen(false)}
                        className="text-[0.65rem] font-bold text-gray-400 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[0.65rem] uppercase font-bold text-gray-400">Reason</span>
                      <select
                        value={reportReason}
                        onChange={(e) => setReportReason(e.target.value as ProfileReportReason)}
                        className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-2 text-xs text-white outline-none focus:border-rose-400/50"
                      >
                        {REPORT_REASON_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <div className="flex items-center justify-between text-[0.65rem]">
                        <span className="uppercase font-bold text-gray-400">Details (optional)</span>
                        <span className="tabular-nums text-gray-500">{reportDetails.length} / 300</span>
                      </div>
                      <textarea
                        rows={2}
                        maxLength={300}
                        value={reportDetails}
                        onChange={(e) => setReportDetails(e.target.value)}
                        placeholder="Add brief context for moderators..."
                        className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-2 text-xs text-white outline-none focus:border-rose-400/50 resize-none"
                      />
                    </label>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReportOpen(false)}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-gray-300 bg-white/5 hover:bg-white/10"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={reportSubmitting}
                        onClick={() => void handleSubmitReport()}
                        className="px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase bg-rose-500 hover:bg-rose-400 text-white disabled:opacity-50"
                      >
                        {reportSubmitting ? 'Sending...' : 'Submit Report'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
