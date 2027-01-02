import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Bell, Flame, Play, RefreshCw, Users, Vault } from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  BadgeDefinition,
  SocialEconomyConfig,
  SocialFriendsConfig,
  SocialFriendStreaksConfig,
  SocialFriendVaultsConfig,
  SocialNudgesConfig,
} from '../../types';
import InfoHint from './InfoHint';
import NumericInput from './NumericInput';
import { describeSocialCadences } from './cadenceLabels';

interface FriendsVaultsConfigPanelProps {
  isGlobalScope: boolean;
  selectedPlatform: string;
  cadences: SocialEconomyConfig['cadences'];
  friends: SocialFriendsConfig;
  friendStreaks: SocialFriendStreaksConfig;
  friendVaults: SocialFriendVaultsConfig;
  nudges: SocialNudgesConfig;
  overriddenFriends: boolean;
  overriddenStreaks: boolean;
  overriddenVaults: boolean;
  overriddenNudges: boolean;
  dropTables: SocialEconomyConfig['drops']['tables'];
  onToggleOverride: (section: 'friends' | 'friendStreaks' | 'friendVaults' | 'nudges') => void;
  onPatchFriends: (patch: Partial<SocialFriendsConfig>) => void;
  onPatchStreaks: (patch: Partial<SocialFriendStreaksConfig>) => void;
  onPatchVaults: (patch: Partial<SocialFriendVaultsConfig>) => void;
  onPatchNudges: (patch: Partial<SocialNudgesConfig>) => void;
}

function NumControl({
  label,
  value,
  min,
  max,
  hint,
  defaultText,
  rangeText,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  hint: string;
  defaultText?: string;
  rangeText?: string;
  disabled?: boolean;
  onChange: (val: number) => void;
}) {
  return (
    <label className={`block space-y-1 ${disabled ? 'opacity-50' : ''}`}>
      <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
        <span>{label}</span>
        <InfoHint
          label={`${label} info`}
          text={hint}
          defaultText={defaultText}
          rangeText={rangeText ?? `${min}–${max}`}
        />
      </span>
      <NumericInput
        min={min}
        max={max}
        integer
        disabled={disabled}
        value={value}
        label={label}
        onChangeValue={onChange}
        className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white tabular-nums outline-none focus:border-[#00d4ff]/60 disabled:cursor-not-allowed"
      />
    </label>
  );
}

function ToggleControl({
  label,
  checked,
  hint,
  defaultText,
  onChange,
}: {
  label: string;
  checked: boolean;
  hint: string;
  defaultText?: string;
  onChange: (val: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 accent-[#00ff88]"
      />
      <span className="text-[0.68rem] font-bold text-gray-200 inline-flex items-center gap-1">
        <span>{label}</span>
        <InfoHint label={`${label} info`} text={hint} defaultText={defaultText} />
      </span>
    </label>
  );
}

export default function FriendsVaultsConfigPanel({
  isGlobalScope,
  selectedPlatform,
  cadences,
  friends,
  friendStreaks,
  friendVaults,
  nudges,
  overriddenFriends,
  overriddenStreaks,
  overriddenVaults,
  overriddenNudges,
  dropTables,
  onToggleOverride,
  onPatchFriends,
  onPatchStreaks,
  onPatchVaults,
  onPatchNudges,
}: FriendsVaultsConfigPanelProps) {
  const schedule = describeSocialCadences(cadences);
  const [badges, setBadges] = useState<BadgeDefinition[]>([]);
  const [overview, setOverview] = useState<{
    acceptedFriendships: number;
    pendingRequests: number;
    blockedPairs: number;
    activeVaults: number;
    activeInviteLinks: number;
    streakPayoutsCount: number;
    streakTotalAwardedP: number;
    vaultPayoutsCount: number;
    vaultTotalAwardedP: number;
  } | null>(null);
  const [recentStreaks, setRecentStreaks] = useState<any[]>([]);
  const [recentVaults, setRecentVaults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [settling, setSettling] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (isGlobalScope) return;
    setLoading(true);
    try {
      const [ov, st, bd] = await Promise.all([
        dataService.getAdminFriendsOverview(selectedPlatform),
        dataService.getAdminFriendSettlements(selectedPlatform, 15),
        dataService.getAdminBadges(selectedPlatform),
      ]);
      setOverview(ov);
      setRecentStreaks(st.streaks);
      setRecentVaults(st.vaults);
      setBadges(bd.badges.filter((b) => b.isActive));
    } catch {
      // Non-fatal preview error
    } finally {
      setLoading(false);
    }
  }, [isGlobalScope, selectedPlatform]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const runSettlement = async (scope: 'streaks' | 'vaults' | 'both', dryRun: boolean) => {
    if (isGlobalScope || settling) return;
    setSettling(true);
    setMsg(null);
    try {
      const res = await dataService.runAdminFriendSettlement(selectedPlatform, { scope, dryRun });
      const sTxt = res.streaks ? `Streaks: ${res.streaks.pairsPaid}/${res.streaks.pairsChecked} paid (${res.streaks.totalAwardedP}P)` : '';
      const vTxt = res.vaults ? `Vaults: ${res.vaults.vaultsPaid}/${res.vaults.vaultsChecked} paid (${res.vaults.totalAwardedP}P)` : '';
      setMsg(`${dryRun ? '[Dry Run] ' : ''}${[sTxt, vTxt].filter(Boolean).join(' · ')}`);
      if (!dryRun) await loadData();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Settlement failed.');
    } finally {
      setSettling(false);
    }
  };

  const renderOverrideHeader = (
    section: 'friends' | 'friendStreaks' | 'friendVaults' | 'nudges',
    title: string,
    hint: string,
    icon: ReactNode,
    isOverridden: boolean
  ) => (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
      <div className="flex items-center gap-2">
        {icon}
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
          <span>{title}</span>
          <InfoHint label={`${title} info`} text={hint} />
        </h4>
      </div>
      {!isGlobalScope && (
        <button
          type="button"
          onClick={() => onToggleOverride(section)}
          className={`px-2 py-1 rounded-lg text-[0.62rem] font-extrabold uppercase border ${
            isOverridden
              ? 'bg-[#eb008b]/20 text-[#ff9ad7] border-[#eb008b]/40'
              : 'bg-white/5 text-gray-400 border-white/10'
          }`}
        >
          {isOverridden ? 'Override On' : 'Inherit Global'}
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Friends Graph & Invite Links */}
      <div className="glass-card p-4 rounded-xl space-y-3">
        {renderOverrideHeader(
          'friends',
          'Friends Graph & Invite Links',
          'Controls member-to-member connections, friend limits, invite link lifetimes, and anti-spam cooldowns.',
          <Users size={15} className="text-[#00d4ff]" />,
          overriddenFriends
        )}
        {(isGlobalScope || overriddenFriends) && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-4">
              <ToggleControl
                label="Friends Enabled"
                checked={friends.enabled}
                onChange={(v) => onPatchFriends({ enabled: v })}
                hint="Master switch for friend requests and connections. Turning this off blocks new requests without deleting existing friendships."
                defaultText="On"
              />
              <ToggleControl
                label="Invite Links Enabled"
                checked={friends.inviteLinkEnabled}
                onChange={(v) => onPatchFriends({ inviteLinkEnabled: v })}
                hint="Lets members generate shareable invite codes to connect with friends directly."
                defaultText="On"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <NumControl label="Max Friends" value={friends.maxActiveFriends} min={1} max={500} hint="Maximum accepted friends allowed per member." defaultText="50" onChange={(v) => onPatchFriends({ maxActiveFriends: v })} />
              <NumControl label="Max Pending Out" value={friends.maxPendingOutgoing} min={1} max={100} hint="Maximum open outgoing friend requests allowed at once." defaultText="20" onChange={(v) => onPatchFriends({ maxPendingOutgoing: v })} />
              <NumControl label="Daily Request Cap" value={friends.maxRequestsPerDay} min={1} max={100} hint="Maximum friend requests a member can send in any 24-hour window." defaultText="15" onChange={(v) => onPatchFriends({ maxRequestsPerDay: v })} />
              <NumControl label="Decline Cooldown (h)" value={friends.declineCooldownHours} min={0} max={720} hint="Hours to wait before a declined requester can send another request to the same member." defaultText="24h" onChange={(v) => onPatchFriends({ declineCooldownHours: v })} />
              <NumControl label="Invite Max Uses" value={friends.inviteLinkDefaultMaxUses} min={1} max={100} hint="How many times a generated invite code can be redeemed." defaultText="10" onChange={(v) => onPatchFriends({ inviteLinkDefaultMaxUses: v })} />
              <NumControl label="Invite Expiry (h)" value={friends.inviteLinkExpiresHours} min={1} max={2160} hint="How many hours a generated invite code stays valid before expiring." defaultText="168h (7 days)" onChange={(v) => onPatchFriends({ inviteLinkExpiresHours: v })} />
            </div>
          </div>
        )}
      </div>

      {/* Two-Way Referral Streaks */}
      <div className="glass-card p-4 rounded-xl space-y-3">
        {renderOverrideHeader(
          'friendStreaks',
          'Two-Way Referral Streaks',
          `Weekly recurring bonuses paid when both linked friends hit the survey target and pass fraud cluster checks. Settles on ${schedule.friendStreak}.`,
          <Flame size={15} className="text-amber-400" />,
          overriddenStreaks
        )}
        {(isGlobalScope || overriddenStreaks) && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-4">
              <ToggleControl label="Streaks Enabled" checked={friendStreaks.enabled} onChange={(v) => onPatchStreaks({ enabled: v })} hint="Enables weekly two-way Friend Streak tracking and bonus payouts." defaultText="On" />
              <ToggleControl label="Require Referral Link" checked={friendStreaks.requireReferralLink} onChange={(v) => onPatchStreaks({ requireReferralLink: v })} hint="When on, only referral-linked friends earn streak bonuses. Turn off to include any accepted friend pair." defaultText="On" />
              <ToggleControl label="Replace Commission Bonus" checked={friendStreaks.replaceSignupBonus} onChange={(v) => onPatchStreaks({ replaceSignupBonus: v })} hint="When on, disables per-survey referral percentage commissions so recurring streaks replace them." defaultText="Off" />
              <ToggleControl label="Auto-Settle" checked={friendStreaks.autoSettle} onChange={(v) => onPatchStreaks({ autoSettle: v })} hint={`Automatically settles closed windows after ${schedule.friendStreak} without duplicate payouts.`} defaultText="On" />
              <ToggleControl label="Reset On Skip" checked={friendStreaks.resetStreakOnSkip} onChange={(v) => onPatchStreaks({ resetStreakOnSkip: v })} hint="Resets the pair streak counter to zero if either member misses a week or fails eligibility." defaultText="On" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <NumControl label="Min Surveys / Wk" value={friendStreaks.minSurveysPerUserPerWeek} min={1} max={100} hint="Net completed surveys each friend must finish before settlement." defaultText="2" onChange={(v) => onPatchStreaks({ minSurveysPerUserPerWeek: v })} />
              <NumControl label="Bonus / User (P)" value={friendStreaks.bonusPerUserP} min={0} max={100000} hint="Base points awarded to each friend per qualifying week before streak multipliers and pair caps." defaultText="50" onChange={(v) => onPatchStreaks({ bonusPerUserP: v })} />
              <NumControl label="Bonus / User (XP)" value={friendStreaks.bonusPerUserXp} min={0} max={100000} hint="Experience points awarded to each friend per qualifying week." defaultText="40" onChange={(v) => onPatchStreaks({ bonusPerUserXp: v })} />
              <label className="block space-y-1">
                <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                  <span>Funding Pool</span>
                  <InfoHint label="Streak funding pool info" text="Treasury pool debited for streak payouts. Respects the minimum pool floor configured above." defaultText="Referrals" />
                </span>
                <select
                  value={friendStreaks.fundingPool}
                  onChange={(e) => onPatchStreaks({ fundingPool: e.target.value as any })}
                  className="w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                >
                  <option value="referrals">Referrals Pool</option>
                  <option value="perks">Perks Pool</option>
                  <option value="reserve">Reserve Pool</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                  <span>Milestone Badge</span>
                  <InfoHint label="Streak badge info" text="Optional badge from your Badge Catalog awarded on streak payout. Choose None to skip." />
                </span>
                <select
                  value={friendStreaks.badgeKey ?? ''}
                  onChange={(e) => onPatchStreaks({ badgeKey: e.target.value || null })}
                  className="w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                >
                  <option value="">None</option>
                  {badges.map((b) => (
                    <option key={b.badgeKey} value={b.badgeKey}>{b.title}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Shared Streaks & Friend Vaults */}
      <div className="glass-card p-4 rounded-xl space-y-3">
        {renderOverrideHeader(
          'friendVaults',
          'Shared Streaks & Friend Vaults',
          `Small groups of linked friends unlock a shared bonus vault together on ${schedule.friendVault}. Respects your weekly pair cap, max boost ceiling, and pool floors.`,
          <Vault size={15} className="text-[#eb008b]" />,
          overriddenVaults
        )}
        {(isGlobalScope || overriddenVaults) && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-4">
              <ToggleControl label="Vaults Enabled" checked={friendVaults.enabled} onChange={(v) => onPatchVaults({ enabled: v })} hint={`Master toggle for Friend Vault creation and unlocks on ${schedule.friendVault}.`} defaultText="On" />
              <ToggleControl label="Allow Multiple Vaults Together" checked={friendVaults.allowMultipleVaultsTogether ?? false} onChange={(v) => onPatchVaults({ allowMultipleVaultsTogether: v })} hint="Allow the same friends to team up across multiple active vaults at once. Turn off to enforce the Max Shared / Pair limit." defaultText="Off" />
              <ToggleControl label="Require All Members Clean" checked={friendVaults.requireAllMembersClean} onChange={(v) => onPatchVaults({ requireAllMembersClean: v })} hint="Blocks the entire vault payout if any active member is flagged, on hold, or shares an unwhitelisted fraud cluster. Turn off to pay only clean members." defaultText="On" />
              <ToggleControl label="Auto-Settle" checked={friendVaults.autoSettle} onChange={(v) => onPatchVaults({ autoSettle: v })} hint={`Automatically settles closed windows after ${schedule.friendVault} without duplicate payouts.`} defaultText="On" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <NumControl label="Min Members" value={friendVaults.minMembers} min={2} max={4} hint="Minimum active members (owner included) required to unlock a vault." defaultText="2" onChange={(v) => onPatchVaults({ minMembers: v })} />
              <NumControl label="Max Members" value={friendVaults.maxMembers} min={2} max={4} hint="Maximum active members allowed in a vault (owner plus 1–3 friends)." defaultText="4" onChange={(v) => onPatchVaults({ maxMembers: v })} />
              <NumControl label="Max Owned / User" value={friendVaults.maxActiveVaultsPerOwner ?? 3} min={0} max={50} hint="Maximum active Friend Vaults a single member can create and own at once. Set to 0 to pause new vault creation." defaultText="3" rangeText="0–50" onChange={(v) => onPatchVaults({ maxActiveVaultsPerOwner: v })} />
              <NumControl label="Max Joins Total" value={friendVaults.maxTotalVaultMemberships ?? 3} min={0} max={50} hint="Maximum total active vaults a member can belong to at once (owned or joined, with any friends). Set to 0 for unlimited." defaultText="3" rangeText="0–50 (0 = Unlimited)" onChange={(v) => onPatchVaults({ maxTotalVaultMemberships: v })} />
              <NumControl label="Max Shared / Pair" value={friendVaults.maxSharedVaultsPerPair ?? 1} min={1} max={25} disabled={Boolean(friendVaults.allowMultipleVaultsTogether)} hint="Maximum active vaults any two friends can share together when Allow Multiple Vaults Together is off." defaultText="1" rangeText="1–25" onChange={(v) => onPatchVaults({ maxSharedVaultsPerPair: v })} />
              <NumControl label="Surveys / Member" value={friendVaults.minSurveysPerMemberPerWeek} min={1} max={100} hint="Net completed surveys each active member must finish per cycle." defaultText="3" onChange={(v) => onPatchVaults({ minSurveysPerMemberPerWeek: v })} />
              <NumControl label="Base Bonus (P)" value={friendVaults.baseVaultBonusP} min={0} max={100000} hint="Base points awarded to each eligible member when the vault unlocks." defaultText="100" onChange={(v) => onPatchVaults({ baseVaultBonusP: v })} />
              <NumControl label="Extra Member +P" value={friendVaults.perExtraMemberBonusP} min={0} max={100000} hint="Additional points awarded per extra member above the minimum vault size." defaultText="25" onChange={(v) => onPatchVaults({ perExtraMemberBonusP: v })} />
              <NumControl label="Bonus XP" value={friendVaults.baseVaultBonusXp} min={0} max={100000} hint="Experience points awarded to each eligible member on unlock." defaultText="75" onChange={(v) => onPatchVaults({ baseVaultBonusXp: v })} />
              <NumControl label="Boost Reward %" value={friendVaults.boostPctReward} min={0} max={100} hint="Timed earnings boost granted on unlock, limited by your Max Total Boost % ceiling." defaultText="10%" onChange={(v) => onPatchVaults({ boostPctReward: v })} />
              <NumControl label="Boost Hours" value={friendVaults.boostDurationHours} min={1} max={168} hint="Duration in hours for the timed boost granted by a vault unlock." defaultText="24h" onChange={(v) => onPatchVaults({ boostDurationHours: v })} />
              <label className="block space-y-1">
                <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                  <span>Funding Pool</span>
                  <InfoHint label="Vault funding pool info" text="Treasury pool debited for vault point payouts. Respects the minimum pool floor configured above." defaultText="Perks" />
                </span>
                <select value={friendVaults.fundingPool} onChange={(e) => onPatchVaults({ fundingPool: e.target.value as any })} className="w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white outline-none">
                  <option value="perks">Perks Pool</option>
                  <option value="referrals">Referrals Pool</option>
                  <option value="reserve">Reserve Pool</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                  <span>Bonus Drop Table</span>
                  <InfoHint label="Vault drop table info" text="Optional mystery drop table awarded to each eligible member when a Friend Vault unlocks." />
                </span>
                <select value={friendVaults.dropTableKey ?? ''} onChange={(e) => onPatchVaults({ dropTableKey: e.target.value || null })} className="w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white outline-none">
                  <option value="">None</option>
                  {dropTables.map((t) => (
                    <option key={t.key} value={t.key}>{t.label}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                  <span>Unlock Badge</span>
                  <InfoHint label="Vault badge info" text="Optional badge from your Badge Catalog awarded to members when a Friend Vault unlocks." />
                </span>
                <select value={friendVaults.badgeKey ?? ''} onChange={(e) => onPatchVaults({ badgeKey: e.target.value || null })} className="w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white outline-none">
                  <option value="">None</option>
                  {badges.map((b) => (
                    <option key={b.badgeKey} value={b.badgeKey}>{b.title}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Lightweight In-App Nudges */}
      <div className="glass-card p-4 rounded-xl space-y-3">
        {renderOverrideHeader(
          'nudges',
          'Lightweight In-App Nudges',
          'Live, non-spammy reminders driven by Friend Streak and Friend Vault progress. Respects dismiss, snooze, and member opt-out.',
          <Bell size={15} className="text-[#00ff88]" />,
          overriddenNudges
        )}
        {(isGlobalScope || overriddenNudges) && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-4">
              <ToggleControl label="Nudges Enabled" checked={nudges.enabled} onChange={(v) => onPatchNudges({ enabled: v })} hint="Master toggle for in-app Friend Vault and Friend Streak reminder banners." defaultText="On" />
              <ToggleControl label="Vault Nudges" checked={nudges.showVaultNudge} onChange={(v) => onPatchNudges({ showVaultNudge: v })} hint={`Shows reminders when a member is close to unlocking their ${schedule.friendVaultDay} Friend Vault.`} defaultText="On" />
              <ToggleControl label="Streak Nudges" checked={nudges.showStreakNudge} onChange={(v) => onPatchNudges({ showStreakNudge: v })} hint={`Shows reminders when a member is close to keeping a ${schedule.friendStreakDay} Friend Streak alive.`} defaultText="On" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <NumControl label="Max Visible" value={nudges.maxVisiblePerSession} min={1} max={5} hint="Maximum reminder banners shown at the same time." defaultText="2" onChange={(v) => onPatchNudges({ maxVisiblePerSession: v })} />
              <NumControl label="Default Snooze (h)" value={nudges.snoozeHoursDefault} min={1} max={168} hint="Hours a snoozed reminder stays hidden before returning if the goal is still incomplete." defaultText="24h" onChange={(v) => onPatchNudges({ snoozeHoursDefault: v })} />
              <NumControl label="Near-Unlock Threshold" value={nudges.nearUnlockSurveysRemaining} min={1} max={25} hint="Only show a reminder when this many surveys or fewer remain to unlock." defaultText="2" onChange={(v) => onPatchNudges({ nearUnlockSurveysRemaining: v })} />
            </div>
          </div>
        )}
      </div>

      {/* Live Overview & Manual Settlement */}
      {!isGlobalScope && (
        <div className="glass-card p-4 rounded-xl space-y-3 border border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
              <span>Live Overview &amp; Settlement Controls</span>
              <InfoHint
                label="Settlement controls info"
                text={`Review live counts and run or preview settlements for the most recently closed window. Streaks settle ${schedule.friendStreak}; Vaults settle ${schedule.friendVault}.`}
              />
            </h4>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void loadData()} disabled={loading} className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300">
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              </button>
              <button type="button" disabled={settling} onClick={() => void runSettlement('both', true)} className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[0.65rem] font-extrabold uppercase text-white">
                Dry Run
              </button>
              <button type="button" disabled={settling} onClick={() => void runSettlement('both', false)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#00d4ff] hover:bg-[#5ce1ff] text-black text-[0.65rem] font-extrabold uppercase disabled:opacity-50">
                <Play size={11} />
                Settle Closed Window
              </button>
            </div>
          </div>

          {msg && <div className="text-xs text-[#00ff88] bg-[#00ff88]/10 border border-[#00ff88]/25 rounded-lg px-3 py-1.5">{msg}</div>}

          {overview && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              <div className="rounded-lg bg-black/40 border border-white/10 p-2.5"><div className="text-[0.6rem] text-gray-400 uppercase">Friends</div><div className="font-mono font-bold text-white">{overview.acceptedFriendships}</div></div>
              <div className="rounded-lg bg-black/40 border border-white/10 p-2.5"><div className="text-[0.6rem] text-gray-400 uppercase">Pending / Blocked</div><div className="font-mono font-bold text-white">{overview.pendingRequests} / {overview.blockedPairs}</div></div>
              <div className="rounded-lg bg-black/40 border border-white/10 p-2.5"><div className="text-[0.6rem] text-gray-400 uppercase">Active Vaults</div><div className="font-mono font-bold text-[#eb008b]">{overview.activeVaults}</div></div>
              <div className="rounded-lg bg-black/40 border border-white/10 p-2.5"><div className="text-[0.6rem] text-gray-400 uppercase">Streak Paid</div><div className="font-mono font-bold text-amber-300">{overview.streakPayoutsCount} ({overview.streakTotalAwardedP}P)</div></div>
              <div className="rounded-lg bg-black/40 border border-white/10 p-2.5"><div className="text-[0.6rem] text-gray-400 uppercase">Vault Paid</div><div className="font-mono font-bold text-[#00ff88]">{overview.vaultPayoutsCount} ({overview.vaultTotalAwardedP}P)</div></div>
            </div>
          )}

          {(recentStreaks.length > 0 || recentVaults.length > 0) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[0.68rem]">
              <div className="rounded-lg bg-black/35 border border-white/10 p-2.5 space-y-1">
                <div className="font-extrabold uppercase text-gray-300">Recent Streak Logs</div>
                {recentStreaks.slice(0, 5).map((s) => (
                  <div key={s.id} className="flex justify-between gap-2 text-gray-400">
                    <span className="truncate">@{s.lowUsername} ↔ @{s.highUsername}</span>
                    <span className="font-mono shrink-0">{s.status} ({s.awardedLowP + s.awardedHighP}P)</span>
                  </div>
                ))}
              </div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2.5 space-y-1">
                <div className="font-extrabold uppercase text-gray-300">Recent Vault Logs</div>
                {recentVaults.slice(0, 5).map((v) => (
                  <div key={v.id} className="flex justify-between gap-2 text-gray-400">
                    <span className="truncate">{v.vaultName}</span>
                    <span className="font-mono shrink-0">{v.status} ({v.totalAwardedP}P)</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
