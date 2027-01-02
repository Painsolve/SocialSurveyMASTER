import { useEffect, useState } from 'react';
import { Award, Ban, Eraser, Eye, EyeOff, Plus, RotateCcw, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { dataService } from '../../services/dataService';
import type { BadgeDefinition, BadgeTier, PublicBadge } from '../../types';
import InfoHint from './InfoHint';

export interface AdminUserPublicBadge extends PublicBadge {
  isSuppressed: boolean;
  suppressedReason: string | null;
}

export interface AdminUserPublicProfileData {
  username: string;
  level: number;
  rankTitle: string;
  memberSince: string;
  bio: string | null;
  publicProfileEnabled: boolean;
  featuredBadgeKey: string | null;
  topPercentileLabel: string | null;
  openReportsCount: number;
  stats: {
    surveysCompleted: number;
    communitySurveysHosted: number;
    podiumFinishes: number;
  };
  badges: AdminUserPublicBadge[];
}

interface AdminUserPublicProfilePanelProps {
  platformId: string;
  userId: string;
  profile: AdminUserPublicProfileData;
  canEdit: boolean;
  onUpdated: (next: AdminUserPublicProfileData) => void;
  onNotify: (message: string, type?: 'success' | 'info' | 'error') => void;
}

const TIER_PILL: Record<BadgeTier, string> = {
  bronze: 'bg-amber-900/30 text-amber-200 border-amber-600/40',
  silver: 'bg-slate-400/15 text-slate-100 border-slate-300/35',
  gold: 'bg-yellow-500/15 text-yellow-200 border-yellow-400/45',
  mythic: 'bg-[#eb008b]/20 text-[#ff9ad7] border-[#eb008b]/50',
};

export default function AdminUserPublicProfilePanel({
  platformId,
  userId,
  profile,
  canEdit,
  onUpdated,
  onNotify,
}: AdminUserPublicProfilePanelProps) {
  const [publicEnabled, setPublicEnabled] = useState(profile.publicProfileEnabled);
  const [bio, setBio] = useState(profile.bio ?? '');
  const [featuredBadgeKey, setFeaturedBadgeKey] = useState<string>(profile.featuredBadgeKey ?? '');
  const [revokeSet, setRevokeSet] = useState<string[]>([]);
  const [suppressSet, setSuppressSet] = useState<string[]>([]);
  const [unsuppressSet, setUnsuppressSet] = useState<string[]>([]);
  const [grantSet, setGrantSet] = useState<string[]>([]);
  const [grantCandidate, setGrantCandidate] = useState('');
  const [catalog, setCatalog] = useState<BadgeDefinition[]>([]);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPublicEnabled(profile.publicProfileEnabled);
    setBio(profile.bio ?? '');
    setFeaturedBadgeKey(profile.featuredBadgeKey ?? '');
    setRevokeSet([]);
    setSuppressSet([]);
    setUnsuppressSet([]);
    setGrantSet([]);
    setGrantCandidate('');
    setReason('');
  }, [userId, profile]);

  useEffect(() => {
    let cancelled = false;
    dataService
      .getAdminBadges(platformId)
      .then((res) => {
        if (!cancelled) setCatalog(res.badges);
      })
      .catch(() => {
        if (!cancelled) setCatalog([]);
      });
    return () => {
      cancelled = true;
    };
  }, [platformId]);

  const toggleRevoke = (badgeKey: string) => {
    setSuppressSet((prev) => prev.filter((k) => k !== badgeKey));
    setRevokeSet((prev) => {
      const next = prev.includes(badgeKey)
        ? prev.filter((k) => k !== badgeKey)
        : [...prev, badgeKey];
      if (next.includes(featuredBadgeKey)) {
        setFeaturedBadgeKey('');
      }
      return next;
    });
  };

  const toggleSuppress = (badgeKey: string) => {
    setRevokeSet((prev) => prev.filter((k) => k !== badgeKey));
    setSuppressSet((prev) => {
      const next = prev.includes(badgeKey)
        ? prev.filter((k) => k !== badgeKey)
        : [...prev, badgeKey];
      if (next.includes(featuredBadgeKey)) {
        setFeaturedBadgeKey('');
      }
      return next;
    });
  };

  const toggleUnsuppress = (badgeKey: string) => {
    setUnsuppressSet((prev) =>
      prev.includes(badgeKey) ? prev.filter((k) => k !== badgeKey) : [...prev, badgeKey]
    );
  };

  const activeBadges = profile.badges.filter(
    (b) =>
      !b.isSuppressed &&
      !revokeSet.includes(b.badgeKey) &&
      !suppressSet.includes(b.badgeKey)
  );
  const suppressedCount = profile.badges.filter((b) => b.isSuppressed).length;

  const ownedKeys = new Set(profile.badges.map((b) => b.badgeKey));
  const grantableCatalog = catalog.filter(
    (c) => c.isActive && !ownedKeys.has(c.badgeKey) && !grantSet.includes(c.badgeKey)
  );

  const isDirty =
    publicEnabled !== profile.publicProfileEnabled ||
    (bio.trim() || null) !== (profile.bio || null) ||
    (featuredBadgeKey || null) !== (profile.featuredBadgeKey || null) ||
    revokeSet.length > 0 ||
    suppressSet.length > 0 ||
    unsuppressSet.length > 0 ||
    grantSet.length > 0;

  const handleSave = async () => {
    if (!canEdit || !isDirty) return;
    setSaving(true);
    try {
      const res = await dataService.updateAdminUserPublicProfile(platformId, userId, {
        publicProfileEnabled: publicEnabled,
        bio: bio.trim() ? bio.trim() : null,
        featuredBadgeKey: featuredBadgeKey || null,
        revokeBadgeKeys: revokeSet,
        suppressBadgeKeys: suppressSet,
        unsuppressBadgeKeys: unsuppressSet,
        grantBadgeKeys: grantSet,
        reason: reason.trim() || undefined,
      });
      onUpdated(res.publicProfile);
      setRevokeSet([]);
      setSuppressSet([]);
      setUnsuppressSet([]);
      setGrantSet([]);
      setGrantCandidate('');
      setReason('');
      onNotify(`Public profile updated for ${profile.username}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update public profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2">
          {profile.publicProfileEnabled ? (
            <Eye size={15} className="text-[#00d4ff]" />
          ) : (
            <EyeOff size={15} className="text-amber-300" />
          )}
          <span className="text-xs font-extrabold uppercase text-white inline-flex items-center gap-1.5">
            <span>Public Profile &amp; Badges Moderation</span>
            <InfoHint
              label="Public Profile Moderation info"
              text="Inspect and moderate this member's public profile card even when set to private. Changes are recorded in the staff audit log."
            />
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[0.6rem] font-extrabold uppercase">
          <span
            className={`px-2 py-0.5 rounded border ${
              profile.publicProfileEnabled
                ? 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
                : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
            }`}
          >
            {profile.publicProfileEnabled ? 'Public' : 'Private'}
          </span>
          {profile.openReportsCount > 0 && (
            <span className="px-2 py-0.5 rounded border bg-rose-500/20 border-rose-500/45 text-rose-200 inline-flex items-center gap-1">
              <ShieldAlert size={10} />
              {profile.openReportsCount} Open {profile.openReportsCount === 1 ? 'Report' : 'Reports'}
            </span>
          )}
          {profile.topPercentileLabel && (
            <span className="px-2 py-0.5 rounded border bg-[#00d4ff]/15 border-[#00d4ff]/30 text-[#00d4ff]">
              {profile.topPercentileLabel}
            </span>
          )}
        </div>
      </div>

      {/* Stats Summary */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-black/40 border border-white/10 p-2.5">
          <span className="text-[0.55rem] uppercase font-bold text-gray-400 block">Surveys</span>
          <span className="text-sm font-extrabold tabular-nums text-[#00ff88]">
            {profile.stats.surveysCompleted.toLocaleString()}
          </span>
        </div>
        <div className="rounded-lg bg-black/40 border border-white/10 p-2.5">
          <span className="text-[0.55rem] uppercase font-bold text-gray-400 block">Hosted Polls</span>
          <span className="text-sm font-extrabold tabular-nums text-[#00d4ff]">
            {profile.stats.communitySurveysHosted.toLocaleString()}
          </span>
        </div>
        <div className="rounded-lg bg-black/40 border border-white/10 p-2.5">
          <span className="text-[0.55rem] uppercase font-bold text-gray-400 block">Podiums</span>
          <span className="text-sm font-extrabold tabular-nums text-amber-300">
            {profile.stats.podiumFinishes.toLocaleString()}
          </span>
        </div>
      </div>

      {/* Visibility & Bio Controls */}
      <div className="space-y-3">
        <label className="flex items-center justify-between gap-3 cursor-pointer select-none bg-black/30 border border-white/10 rounded-lg px-3 py-2">
          <div className="min-w-0">
            <span className="text-xs font-bold text-white inline-flex items-center gap-1.5">
              <span>Public Profile Visible</span>
              <InfoHint
                label="Public Profile Visibility toggle info"
                text="Turn off to hide this member's profile card and make their handle non-clickable in Leaderboards, Chat, and Community Surveys."
              />
            </span>
          </div>
          <input
            type="checkbox"
            disabled={!canEdit}
            checked={publicEnabled}
            onChange={(e) => setPublicEnabled(e.target.checked)}
            className="w-4 h-4 accent-[#00d4ff] shrink-0 disabled:opacity-50"
          />
        </label>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[0.65rem]">
            <span className="uppercase font-bold text-gray-300 inline-flex items-center gap-1">
              <span>Public Bio</span>
              <InfoHint
                label="Public Bio moderation info"
                text="Edit or wipe flagged bio content (max 160 characters). Staff edits bypass member URL/blocklist filters so you can replace text cleanly."
              />
            </span>
            <div className="flex items-center gap-2">
              <span className="tabular-nums text-gray-400">{bio.length} / 160</span>
              {canEdit && bio.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBio('')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-200 text-[0.6rem] font-extrabold uppercase hover:bg-rose-500/25"
                >
                  <Eraser size={10} />
                  Clear
                </button>
              )}
            </div>
          </div>
          <textarea
            rows={2}
            maxLength={160}
            disabled={!canEdit}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="No bio set"
            className="w-full bg-black/45 border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]/50 resize-none disabled:opacity-60"
          />
        </div>

        <label className="block space-y-1">
          <span className="text-[0.65rem] uppercase font-bold text-gray-300 inline-flex items-center gap-1">
            <span>Featured Badge</span>
            <InfoHint
              label="Featured Badge moderation info"
              text="Choose or clear the highlighted badge shown at the top of this member's public profile card."
            />
          </span>
          <select
            disabled={!canEdit}
            value={featuredBadgeKey}
            onChange={(e) => setFeaturedBadgeKey(e.target.value)}
            className="w-full bg-black/45 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/50 disabled:opacity-60"
          >
            <option value="">None (cleared)</option>
            {activeBadges.map((b) => (
              <option key={b.badgeKey} value={b.badgeKey}>
                {b.title} ({b.tier})
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Earned Badges List, Revocation & Suppression */}
      <div className="space-y-2">
        <span className="text-[0.65rem] uppercase font-bold text-gray-300 inline-flex items-center gap-1">
          <Award size={13} className="text-[#eb008b]" />
          <span>
            Badges ({profile.badges.length - suppressedCount} active
            {suppressedCount > 0 ? ` · ${suppressedCount} suppressed` : ''})
          </span>
          <InfoHint
            label="Badges revocation and suppression info"
            text="Podium, group drop, and custom badges can be revoked permanently. Dynamic survey streak and percentile badges are suppressed when removed so automatic sync will not re-grant them until you click Unsuppress."
          />
        </span>

        {profile.badges.length === 0 ? (
          <p className="text-xs text-gray-500 bg-black/30 border border-white/5 rounded-lg px-3 py-2">
            No badges earned yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {profile.badges.map((badge) => {
              const markedRevoke = revokeSet.includes(badge.badgeKey);
              const markedSuppress = suppressSet.includes(badge.badgeKey);
              const markedUnsuppress = unsuppressSet.includes(badge.badgeKey);
              const isDynamic = badge.sourceType === 'streak' || badge.sourceType === 'percentile';
              const isPendingHide = markedRevoke || markedSuppress;

              return (
                <div
                  key={badge.badgeKey}
                  className={`rounded-lg border p-2.5 flex items-start justify-between gap-2 ${
                    badge.isSuppressed && !markedUnsuppress
                      ? 'bg-amber-500/10 border-amber-500/35 opacity-90'
                      : isPendingHide
                        ? 'bg-rose-500/10 border-rose-500/40 opacity-85'
                        : markedUnsuppress
                          ? 'bg-[#00ff88]/10 border-[#00ff88]/35'
                          : 'bg-black/35 border-white/10'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-xs font-bold truncate ${
                          isPendingHide || (badge.isSuppressed && !markedUnsuppress)
                            ? 'line-through text-gray-300'
                            : 'text-white'
                        }`}
                      >
                        {badge.title}
                      </span>
                      <span
                        className={`text-[0.52rem] font-extrabold uppercase px-1.5 py-0.5 rounded border ${
                          TIER_PILL[badge.tier] ?? TIER_PILL.bronze
                        }`}
                      >
                        {badge.tier}
                      </span>
                      {badge.isSuppressed && !markedUnsuppress && (
                        <span className="text-[0.5rem] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200">
                          Suppressed
                        </span>
                      )}
                      {markedUnsuppress && (
                        <span className="text-[0.5rem] font-extrabold uppercase px-1.5 py-0.5 rounded bg-[#00ff88]/20 border border-[#00ff88]/40 text-[#00ff88]">
                          Restoring
                        </span>
                      )}
                    </div>
                    <span className="text-[0.62rem] text-gray-400 block truncate">
                      {badge.sourceType}
                      {isDynamic ? ' · auto-synced' : ''}
                    </span>
                    {badge.isSuppressed && badge.suppressedReason && (
                      <span className="text-[0.6rem] text-amber-200/80 block truncate" title={badge.suppressedReason}>
                        Reason: {badge.suppressedReason}
                      </span>
                    )}
                  </div>
                  {canEdit && (
                    <div className="flex flex-col gap-1 shrink-0">
                      {badge.isSuppressed ? (
                        <button
                          type="button"
                          onClick={() => toggleUnsuppress(badge.badgeKey)}
                          className={`px-2 py-1 rounded text-[0.58rem] font-extrabold uppercase border transition-colors ${
                            markedUnsuppress
                              ? 'bg-white/10 border-white/20 text-gray-200'
                              : 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88] hover:bg-[#00ff88]/20'
                          }`}
                        >
                          {markedUnsuppress ? (
                            'Undo'
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <RotateCcw size={10} /> Unsuppress
                            </span>
                          )}
                        </button>
                      ) : isDynamic ? (
                        <button
                          type="button"
                          onClick={() => toggleSuppress(badge.badgeKey)}
                          className={`px-2 py-1 rounded text-[0.58rem] font-extrabold uppercase border transition-colors ${
                            markedSuppress
                              ? 'bg-white/10 border-white/20 text-gray-200'
                              : 'bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/25'
                          }`}
                        >
                          {markedSuppress ? (
                            'Undo'
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Ban size={10} /> Suppress
                            </span>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleRevoke(badge.badgeKey)}
                          className={`px-2 py-1 rounded text-[0.58rem] font-extrabold uppercase border transition-colors ${
                            markedRevoke
                              ? 'bg-white/10 border-white/20 text-gray-200'
                              : 'bg-rose-500/10 border-rose-500/30 text-rose-300 hover:bg-rose-500/20'
                          }`}
                        >
                          {markedRevoke ? (
                            'Undo'
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Trash2 size={10} /> Revoke
                            </span>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {canEdit && (
          <div className="pt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={grantCandidate}
                onChange={(e) => setGrantCandidate(e.target.value)}
                className="flex-1 min-w-[180px] bg-black/45 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00ff88]/50"
              >
                <option value="">Select badge to grant manually...</option>
                {grantableCatalog.map((b) => (
                  <option key={b.badgeKey} value={b.badgeKey}>
                    {b.title} ({b.tier} · {b.badgeKey})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!grantCandidate}
                onClick={() => {
                  if (!grantCandidate) return;
                  setGrantSet((prev) =>
                    prev.includes(grantCandidate) ? prev : [...prev, grantCandidate]
                  );
                  setGrantCandidate('');
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#00ff88]/15 hover:bg-[#00ff88]/25 border border-[#00ff88]/35 text-[#00ff88] text-[0.65rem] font-extrabold uppercase disabled:opacity-40"
              >
                <Plus size={12} />
                Queue Grant
              </button>
              <InfoHint
                label="Manual Badge Grant info"
                text="Queue any active catalog badge to award directly to this member when you click Save Profile. Recorded in the staff audit log."
              />
            </div>

            {grantSet.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {grantSet.map((k) => {
                  const def = catalog.find((c) => c.badgeKey === k);
                  return (
                    <span
                      key={k}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#00ff88]/15 border border-[#00ff88]/40 text-[#00ff88] text-[0.62rem] font-bold"
                    >
                      +{def?.title ?? k}
                      <button
                        type="button"
                        onClick={() => setGrantSet((prev) => prev.filter((x) => x !== k))}
                        className="hover:text-white"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Audit Reason & Save */}
      {canEdit && (
        <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-2">
          <input
            type="text"
            maxLength={240}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Moderation / audit reason (optional)"
            className="flex-1 min-w-[200px] bg-black/45 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/50"
          />
          <button
            type="button"
            disabled={!isDirty || saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#00d4ff] hover:bg-[#5ce1ff] text-black text-xs font-extrabold uppercase transition-colors disabled:opacity-40"
          >
            <Save size={13} />
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      )}

      {suppressSet.length > 0 && (
        <p className="text-[0.65rem] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 flex items-start gap-1.5">
          <ShieldAlert size={13} className="shrink-0 mt-0.5" />
          <span>
            Suppressed badges stay hidden and will not re-grant during automatic streak or percentile syncs until you click Unsuppress.
          </span>
        </p>
      )}
    </div>
  );
}
