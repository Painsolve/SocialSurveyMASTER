import { type FormEvent, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  AdminPlatformInfo,
  AdminPlatformMaintenanceState,
  BlockedWordRecord,
  ModerationCheckResult,
  ModerationMatchMode,
  ModerationWordCategory,
} from '../../types';
import FloatingSaveBar from '../FloatingSaveBar';
import AdminProfileReportsPanel from './AdminProfileReportsPanel';
import InfoHint from './InfoHint';
import NumericInput from './NumericInput';

interface ModerationPanelProps {
  selectedPlatform: string;
  platform?: AdminPlatformInfo;
  canManageModeration: boolean;
  onRefreshPlatforms: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

const CATEGORY_LABELS: Record<ModerationWordCategory, string> = {
  slur: 'Slur',
  hate: 'Hate / Extremism',
  profanity: 'Profanity',
  sexual: 'Sexual',
  harassment: 'Harassment',
  impersonation: 'Impersonation',
  custom: 'Custom',
};

const CATEGORY_STYLES: Record<ModerationWordCategory, string> = {
  slur: 'bg-red-500/15 border-red-500/40 text-red-300',
  hate: 'bg-red-500/15 border-red-500/40 text-red-300',
  profanity: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
  sexual: 'bg-pink-500/15 border-pink-500/40 text-pink-300',
  harassment: 'bg-orange-500/15 border-orange-500/40 text-orange-300',
  impersonation: 'bg-[#00d4ff]/15 border-[#00d4ff]/40 text-[#00d4ff]',
  custom: 'bg-purple-500/15 border-purple-500/40 text-purple-300',
};

const ALL_CATEGORIES: ModerationWordCategory[] = [
  'slur',
  'hate',
  'profanity',
  'sexual',
  'harassment',
  'impersonation',
  'custom',
];

export default function ModerationPanel({
  selectedPlatform,
  platform,
  canManageModeration,
  onRefreshPlatforms,
  onNotify,
}: ModerationPanelProps) {
  // Platform Maintenance state
  const [maintenance, setMaintenance] = useState<AdminPlatformMaintenanceState | null>(null);
  const [loadingMaint, setLoadingMaint] = useState(false);
  const [savingMaint, setSavingMaint] = useState(false);
  const [maintGraceMinutes, setMaintGraceMinutes] = useState(5);
  const [maintMessage, setMaintMessage] = useState('');
  const [maintTickNow, setMaintTickNow] = useState(() => Date.now());
  const [bypassSearch, setBypassSearch] = useState('');
  const [bypassCandidates, setBypassCandidates] = useState<
    Array<{ id: string; username: string; email: string }>
  >([]);
  const [searchingBypass, setSearchingBypass] = useState(false);

  // Platform Access Gates & Killswitch state
  const [allowRegistration, setAllowRegistration] = useState(true);
  const [allowLogin, setAllowLogin] = useState(true);
  const [savingAccess, setSavingAccess] = useState(false);
  const [confirmRevokeSessions, setConfirmRevokeSessions] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);

  // Blocked Words Filter state
  const [words, setWords] = useState<BlockedWordRecord[]>([]);
  const [loadingWords, setLoadingWords] = useState(false);
  const [wordSearch, setWordSearch] = useState('');
  const [wordCategoryFilter, setWordCategoryFilter] = useState<string>('all');
  const [newTermsInput, setNewTermsInput] = useState('');
  const [newTermCategory, setNewTermCategory] = useState<ModerationWordCategory>('custom');
  const [newTermMatchMode, setNewTermMatchMode] = useState<ModerationMatchMode>('contains');
  const [addingWords, setAddingWords] = useState(false);
  const [busyWordId, setBusyWordId] = useState<string | null>(null);

  // Live tester state
  const [testInput, setTestInput] = useState('');
  const [testingText, setTestingText] = useState(false);
  const [testResult, setTestResult] = useState<ModerationCheckResult | null>(null);

  useEffect(() => {
    if (platform) {
      setAllowRegistration(platform.allowRegistration !== false);
      setAllowLogin(platform.allowLogin !== false);
    }
  }, [platform]);

  const loadMaintenance = async () => {
    setLoadingMaint(true);
    try {
      const state = await dataService.getAdminPlatformMaintenance(selectedPlatform);
      setMaintenance(state);
      setMaintGraceMinutes(state.graceMinutes);
      setMaintMessage(state.message || '');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load maintenance state.', 'error');
    } finally {
      setLoadingMaint(false);
    }
  };

  const loadWords = async () => {
    setLoadingWords(true);
    try {
      const res = await dataService.getModerationBlockedWords();
      setWords(res.words);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load blocked words list.', 'error');
    } finally {
      setLoadingWords(false);
    }
  };

  useEffect(() => {
    setConfirmRevokeSessions(false);
    setBypassSearch('');
    setBypassCandidates([]);
    void loadMaintenance();
  }, [selectedPlatform]);

  useEffect(() => {
    void loadWords();
  }, []);

  useEffect(() => {
    if (maintenance?.phase !== 'grace_period') return;
    const timer = setInterval(() => setMaintTickNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [maintenance?.phase]);

  const effectiveMaintPhase = (() => {
    if (!maintenance?.enabled) return 'normal' as const;
    const endMs = maintenance.graceEndsAt ? Date.parse(maintenance.graceEndsAt) : NaN;
    if (Number.isFinite(endMs) && maintTickNow < endMs) return 'grace_period' as const;
    return 'active' as const;
  })();

  const maintGraceRemainingSec = (() => {
    if (effectiveMaintPhase !== 'grace_period' || !maintenance?.graceEndsAt) return 0;
    return Math.max(0, Math.ceil((Date.parse(maintenance.graceEndsAt) - maintTickNow) / 1000));
  })();

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const handleToggleMaintenance = async (
    payload: Parameters<typeof dataService.updateAdminPlatformMaintenance>[1],
    successMsg?: string
  ) => {
    if (!canManageModeration) return;
    setSavingMaint(true);
    try {
      const updated = await dataService.updateAdminPlatformMaintenance(selectedPlatform, payload);
      setMaintenance(updated);
      setMaintGraceMinutes(updated.graceMinutes);
      setMaintMessage(updated.message || '');
      await onRefreshPlatforms();
      if (successMsg) {
        const shiftSuffix =
          updated.shiftedRoomsCount && updated.shiftedRoomsCount > 0
            ? ` Extended ${updated.shiftedRoomsCount} unsettled Arena room${updated.shiftedRoomsCount === 1 ? '' : 's'} by ${formatDuration(updated.downtimeSeconds ?? 0)}.`
            : '';
        onNotify(`${successMsg}${shiftSuffix}`, 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update maintenance settings.', 'error');
    } finally {
      setSavingMaint(false);
    }
  };

  const handleSearchBypassUsers = async () => {
    const term = bypassSearch.trim();
    if (!term) {
      setBypassCandidates([]);
      return;
    }
    setSearchingBypass(true);
    try {
      const rows = await dataService.getAdminUsers(selectedPlatform, term);
      const existingIds = new Set((maintenance?.bypassUsers ?? []).map((u) => u.id));
      setBypassCandidates(
        rows
          .filter((u: any) => !existingIds.has(String(u.id)))
          .slice(0, 6)
          .map((u: any) => ({
            id: String(u.id),
            username: String(u.username),
            email: String(u.email),
          }))
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to search users.', 'error');
    } finally {
      setSearchingBypass(false);
    }
  };

  const savedAllowRegistration = platform?.allowRegistration !== false;
  const savedAllowLogin = platform?.allowLogin !== false;
  const hasUnsavedAccessChanges =
    canManageModeration &&
    Boolean(platform) &&
    (allowRegistration !== savedAllowRegistration || allowLogin !== savedAllowLogin);

  const handleSaveAccess = async () => {
    if (!canManageModeration) return;
    setSavingAccess(true);
    try {
      await dataService.updatePlatformSecurity(selectedPlatform, {
        allowRegistration,
        allowLogin,
      });
      await onRefreshPlatforms();
      onNotify(`Access gates updated for ${selectedPlatform.toUpperCase()}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update access gates.', 'error');
    } finally {
      setSavingAccess(false);
    }
  };

  const handleCancelAccessChanges = () => {
    setAllowRegistration(savedAllowRegistration);
    setAllowLogin(savedAllowLogin);
  };

  const handleRevokeAllSessions = async () => {
    if (!canManageModeration) return;
    setRevokingSessions(true);
    try {
      const res = await dataService.revokePlatformSessions(selectedPlatform);
      await onRefreshPlatforms();
      setConfirmRevokeSessions(false);
      const countNote =
        typeof res.revokedSessionCount === 'number'
          ? ` (${res.revokedSessionCount} active session${res.revokedSessionCount === 1 ? '' : 's'} revoked)`
          : '';
      onNotify(`${res.message || 'All user sessions have been revoked.'}${countNote}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to revoke platform sessions.', 'error');
    } finally {
      setRevokingSessions(false);
    }
  };

  const handleAddWords = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManageModeration || !newTermsInput.trim()) return;
    setAddingWords(true);
    try {
      const res = await dataService.addModerationBlockedWords({
        term: newTermsInput,
        category: newTermCategory,
        matchMode: newTermMatchMode,
      });
      setNewTermsInput('');
      await loadWords();
      const dupNote =
        res.skippedDuplicates.length > 0
          ? ` (${res.skippedDuplicates.length} duplicate${res.skippedDuplicates.length === 1 ? '' : 's'} skipped)`
          : '';
      onNotify(
        `Added ${res.added.length} blocked term${res.added.length === 1 ? '' : 's'}${dupNote}.`,
        res.added.length > 0 ? 'success' : 'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add blocked terms.', 'error');
    } finally {
      setAddingWords(false);
    }
  };

  const handleUpdateWord = async (
    id: string,
    patch: { category?: ModerationWordCategory; matchMode?: ModerationMatchMode; isActive?: boolean }
  ) => {
    if (!canManageModeration) return;
    setBusyWordId(id);
    try {
      const updated = await dataService.updateModerationBlockedWord(id, patch);
      setWords((prev) => prev.map((w) => (w.id === id ? updated : w)));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update term.', 'error');
    } finally {
      setBusyWordId(null);
    }
  };

  const handleDeleteWord = async (word: BlockedWordRecord) => {
    if (!canManageModeration) return;
    setBusyWordId(word.id);
    try {
      await dataService.deleteModerationBlockedWord(word.id);
      setWords((prev) => prev.filter((w) => w.id !== word.id));
      onNotify(`Removed "${word.term}" from the blocklist.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete term.', 'error');
    } finally {
      setBusyWordId(null);
    }
  };

  const handleTestText = async (e: FormEvent) => {
    e.preventDefault();
    if (!testInput.trim()) {
      setTestResult(null);
      return;
    }
    setTestingText(true);
    try {
      const result = await dataService.testModerationText(testInput.trim());
      setTestResult(result);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to test text.', 'error');
    } finally {
      setTestingText(false);
    }
  };

  const filteredWords = words.filter((w) => {
    if (wordCategoryFilter !== 'all' && w.category !== wordCategoryFilter) return false;
    if (wordSearch.trim() && !w.term.toLowerCase().includes(wordSearch.trim().toLowerCase())) return false;
    return true;
  });

  const activeWordCount = words.filter((w) => w.isActive).length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 flex flex-wrap justify-between items-start gap-4">
        <div>
          <span className="text-[0.6rem] font-extrabold uppercase tracking-widest text-[#eb008b] block mb-1">
            Moderation &amp; Platform Safety · {selectedPlatform.toUpperCase()}
          </span>
          <h3 className="text-base font-extrabold uppercase text-white">
            Maintenance, Access Controls &amp; Word Filter
          </h3>
          <p className="text-xs text-gray-400 mt-1 max-w-2xl">
            Manage platform maintenance windows, signup/login gates, session kill switches, and the shared blocked-words filter used for username screening and future moderation tools.
          </p>
        </div>
        {!canManageModeration && (
          <span className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[0.65rem] font-bold uppercase text-gray-400">
            Read-Only (Super Admin Only)
          </span>
        )}
      </div>

      {/* Platform Maintenance Mode Card */}
      <div
        className={`bg-[#0d0d14] border rounded-2xl p-5 space-y-5 ${
          effectiveMaintPhase === 'active'
            ? 'border-amber-500/50'
            : effectiveMaintPhase === 'grace_period'
              ? 'border-[#00d4ff]/40'
              : 'border-white/10'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between border-b border-white/10 pb-3 gap-3">
          <div className="flex items-center gap-2.5">
            <Wrench
              size={16}
              className={
                effectiveMaintPhase === 'active'
                  ? 'text-amber-400'
                  : effectiveMaintPhase === 'grace_period'
                    ? 'text-[#00d4ff]'
                    : 'text-gray-400'
              }
            />
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                Platform Maintenance Mode ({selectedPlatform.toUpperCase()})
                <InfoHint
                  label="Maintenance Window Behavior"
                  text="Active sessions can finish current work during the grace countdown; 3P partner callbacks stay online, and unsettled Arena room timers automatically extend by actual downtime once ended."
                />
              </h4>
              <p className="text-[0.65rem] text-gray-400">
                Grace countdown blocks new sign-ups, logins, payouts, and new Arena entries while active sessions wrap up. Sessions stay signed in, 3P callbacks stay open, and unsettled Arena timers extend by actual downtime on resume.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2.5 py-1 rounded-full text-[0.62rem] font-mono font-extrabold uppercase border ${
                effectiveMaintPhase === 'active'
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : effectiveMaintPhase === 'grace_period'
                    ? 'bg-[#00d4ff]/15 text-[#00d4ff] border-[#00d4ff]/40'
                    : 'bg-[#00ff88]/10 text-[#00ff88] border-[#00ff88]/30'
              }`}
            >
              {loadingMaint
                ? 'Loading...'
                : effectiveMaintPhase === 'active'
                  ? 'Maintenance Active'
                  : effectiveMaintPhase === 'grace_period'
                    ? `Grace: ${formatDuration(maintGraceRemainingSec)} left`
                    : 'Normal'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Controls */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-3 items-start">
              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1.5">
                  Grace Period (min)
                  <InfoHint
                    label="Grace Countdown"
                    text="Minutes to warn online members and freeze new Arena/payout actions before locking the app completely. Set 0 to lock immediately."
                  />
                </label>
                <NumericInput
                  min={0}
                  max={60}
                  integer
                  label="Grace Period (min)"
                  disabled={!canManageModeration || savingMaint || Boolean(maintenance?.enabled)}
                  value={maintGraceMinutes}
                  onChangeValue={setMaintGraceMinutes}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-mono font-bold text-white tabular-nums outline-none disabled:opacity-60"
                />
                <p className="text-[0.6rem] text-gray-500 mt-1">0 = instant active</p>
              </div>

              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">
                  Optional Message (In-App)
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  disabled={!canManageModeration || savingMaint}
                  value={maintMessage}
                  onChange={(e) => setMaintMessage(e.target.value)}
                  placeholder="Optional custom message shown to users during grace and active maintenance..."
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none resize-none placeholder:text-gray-600 disabled:opacity-60"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!maintenance?.enabled ? (
                <button
                  type="button"
                  disabled={!canManageModeration || savingMaint}
                  onClick={() =>
                    handleToggleMaintenance(
                      { enabled: true, graceMinutes: maintGraceMinutes, message: maintMessage },
                      maintGraceMinutes > 0
                        ? `Maintenance grace countdown started (${maintGraceMinutes} min).`
                        : 'Maintenance mode activated immediately.'
                    )
                  }
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-extrabold uppercase tracking-wider transition-colors disabled:opacity-50"
                >
                  {savingMaint
                    ? 'Starting...'
                    : maintGraceMinutes > 0
                      ? `Enable (${maintGraceMinutes}m Grace)`
                      : 'Enable Immediately'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!canManageModeration || savingMaint}
                    onClick={() =>
                      handleToggleMaintenance({ enabled: false }, 'Maintenance ended — platform is live again.')
                    }
                    className="px-4 py-2.5 rounded-xl bg-[#00ff88] hover:bg-[#00ff88]/90 text-black text-xs font-extrabold uppercase tracking-wider transition-colors disabled:opacity-50"
                  >
                    {savingMaint ? 'Restoring...' : 'End Maintenance Now'}
                  </button>
                  {effectiveMaintPhase === 'grace_period' && (
                    <button
                      type="button"
                      disabled={!canManageModeration || savingMaint}
                      onClick={() =>
                        handleToggleMaintenance(
                          { activateNow: true, message: maintMessage },
                          'Grace skipped — maintenance is now active.'
                        )
                      }
                      className="px-3.5 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-extrabold uppercase tracking-wider transition-colors disabled:opacity-50"
                    >
                      Activate Immediately
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!canManageModeration || savingMaint}
                    onClick={() =>
                      handleToggleMaintenance({ message: maintMessage }, 'Maintenance message updated.')
                    }
                    className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold uppercase tracking-wider transition-colors disabled:opacity-50"
                  >
                    Update Message
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Bypass Users Picker */}
          <div className="bg-black/35 border border-white/10 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.65rem] font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-[#00d4ff]" /> Maintenance Bypass Users
                <InfoHint
                  label="Maintenance Bypass List"
                  text="Specific QA/staff test accounts allowed to sign in and interact normally even while maintenance lock is active."
                />
              </span>
              <span className="text-[0.6rem] font-mono tabular-nums text-gray-400">
                {maintenance?.bypassUsers.length ?? 0} allowed
              </span>
            </div>
            <p className="text-[0.65rem] text-gray-400">
              Approved testers and QA accounts can sign in and use {selectedPlatform.toUpperCase()} normally while maintenance is active.
            </p>

            {canManageModeration && (
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-2 flex-1 min-w-0 bg-black/50 border border-white/15 rounded-xl px-3 py-2">
                  <Search size={13} className="text-gray-500 shrink-0" />
                  <input
                    type="text"
                    value={bypassSearch}
                    onChange={(e) => setBypassSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSearchBypassUsers();
                      }
                    }}
                    placeholder="Search username or email..."
                    className="bg-transparent text-xs text-white w-full outline-none placeholder:text-gray-600"
                  />
                </div>
                <button
                  type="button"
                  disabled={searchingBypass || !bypassSearch.trim()}
                  onClick={() => void handleSearchBypassUsers()}
                  className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold uppercase text-white shrink-0 disabled:opacity-40"
                >
                  {searchingBypass ? '...' : 'Find'}
                </button>
              </div>
            )}

            {bypassCandidates.length > 0 && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto border-t border-white/10 pt-2">
                {bypassCandidates.map((cand) => (
                  <div
                    key={cand.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10"
                  >
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-white block truncate">{cand.username}</span>
                      <span className="text-[0.62rem] text-gray-400 block truncate">{cand.email}</span>
                    </div>
                    <button
                      type="button"
                      disabled={savingMaint}
                      onClick={async () => {
                        await handleToggleMaintenance(
                          { addBypassUserId: cand.id },
                          `${cand.username} added to maintenance bypass.`
                        );
                        setBypassCandidates((prev) => prev.filter((c) => c.id !== cand.id));
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#00d4ff]/20 hover:bg-[#00d4ff]/30 border border-[#00d4ff]/40 text-[#00d4ff] text-[0.62rem] font-extrabold uppercase flex items-center gap-1 shrink-0"
                    >
                      <UserPlus size={11} /> Add
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {(maintenance?.bypassUsers ?? []).length === 0 ? (
                <p className="text-[0.65rem] text-gray-500 italic">No bypass users configured.</p>
              ) : (
                maintenance!.bypassUsers.map((bu) => (
                  <div
                    key={bu.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#00d4ff]/10 border border-[#00d4ff]/25"
                  >
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-white block truncate">{bu.username}</span>
                      <span className="text-[0.62rem] text-gray-400 block truncate">{bu.email}</span>
                    </div>
                    {canManageModeration && (
                      <button
                        type="button"
                        disabled={savingMaint}
                        onClick={() =>
                          handleToggleMaintenance(
                            { removeBypassUserId: bu.id },
                            `${bu.username} removed from maintenance bypass.`
                          )
                        }
                        aria-label={`Remove ${bu.username} from bypass list`}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-red-300 hover:bg-red-500/15 transition-colors shrink-0"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Platform Access Gates & Emergency Killswitch Card */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between border-b border-white/10 pb-3 gap-2">
          <div className="flex items-center gap-2">
            <Users size={16} className="text-[#00ff88]" />
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Platform Access Gates &amp; Emergency Killswitch
              </h4>
              <p className="text-[0.65rem] text-gray-400">
                Control user onboarding and authentication gates or immediately terminate active sessions for {selectedPlatform.toUpperCase()}.
              </p>
            </div>
          </div>
          {platform?.sessionsRevokedAt && (
            <span className="text-[0.6rem] font-mono text-gray-400 bg-black/40 border border-white/10 px-2 py-1 rounded-lg">
              Last Killswitch: {new Date(platform.sessionsRevokedAt).toLocaleString()}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-black/40 border border-white/10 rounded-xl p-4 flex flex-col justify-between space-y-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase text-white inline-flex items-center gap-1.5">
                  New Registrations
                  <InfoHint
                    label="New Registrations Gate"
                    text="Closes account creation on this platform while letting existing members sign in and use the app normally."
                  />
                </span>
                <span
                  className={`text-[0.6rem] font-mono font-bold px-2 py-0.5 rounded-full ${
                    allowRegistration
                      ? 'bg-[#00ff88]/15 text-[#00ff88] border border-[#00ff88]/30'
                      : 'bg-red-500/15 text-red-400 border border-red-500/30'
                  }`}
                >
                  {allowRegistration ? 'OPEN' : 'CLOSED'}
                </span>
              </div>
              <p className="text-[0.65rem] text-gray-400 mt-1">
                Allow new visitors to register accounts. When toggled off, registration attempts are rejected with 403.
              </p>
            </div>
            <label className="flex items-center gap-2.5 cursor-pointer pt-1">
              <input
                type="checkbox"
                disabled={!canManageModeration}
                checked={allowRegistration}
                onChange={(e) => setAllowRegistration(e.target.checked)}
                className="accent-[#00ff88]"
              />
              <span className="text-xs font-bold text-gray-300">Allow New User Signups</span>
            </label>
          </div>

          <div className="bg-black/40 border border-white/10 rounded-xl p-4 flex flex-col justify-between space-y-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase text-white inline-flex items-center gap-1.5">
                  User Logins
                  <InfoHint
                    label="User Logins Gate"
                    text="Pauses sign-ins and JWT refresh requests for members on this platform. Existing access tokens expire naturally unless terminated via Killswitch below."
                  />
                </span>
                <span
                  className={`text-[0.6rem] font-mono font-bold px-2 py-0.5 rounded-full ${
                    allowLogin
                      ? 'bg-[#00ff88]/15 text-[#00ff88] border border-[#00ff88]/30'
                      : 'bg-red-500/15 text-red-400 border border-red-500/30'
                  }`}
                >
                  {allowLogin ? 'ACTIVE' : 'PAUSED'}
                </span>
              </div>
              <p className="text-[0.65rem] text-gray-400 mt-1">
                Allow existing users to log in and renew session tokens. When disabled, logins and refreshes are blocked.
              </p>
            </div>
            <label className="flex items-center gap-2.5 cursor-pointer pt-1">
              <input
                type="checkbox"
                disabled={!canManageModeration}
                checked={allowLogin}
                onChange={(e) => setAllowLogin(e.target.checked)}
                className="accent-[#00d4ff]"
              />
              <span className="text-xs font-bold text-gray-300">Allow User Sign-Ins</span>
            </label>
          </div>
        </div>

        <div className="bg-red-500/10 border border-red-500/25 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-red-400 font-extrabold text-xs uppercase tracking-wider">
              <ShieldAlert size={15} /> Emergency Session Killswitch
              <InfoHint
                label="Emergency Session Killswitch"
                text="Invalidates every active user session and refresh token on this platform immediately. Use during security incidents or emergency lockdowns."
              />
            </div>
            <p className="text-[0.68rem] text-gray-300">
              Forcibly terminate all active user sessions and refresh tokens on <strong className="text-white">{selectedPlatform.toUpperCase()}</strong>. Logged-in users will be signed out on their next action.
            </p>
          </div>

          {confirmRevokeSessions ? (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={revokingSessions}
                onClick={handleRevokeAllSessions}
                className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black uppercase tracking-wider transition-colors disabled:opacity-50"
              >
                {revokingSessions ? 'Terminating...' : 'Confirm Revoke All'}
              </button>
              <button
                type="button"
                disabled={revokingSessions}
                onClick={() => setConfirmRevokeSessions(false)}
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-gray-300 text-xs font-bold uppercase transition-colors"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canManageModeration}
              onClick={() => setConfirmRevokeSessions(true)}
              className="px-4 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-300 text-xs font-extrabold uppercase tracking-wider transition-colors shrink-0 disabled:opacity-50 flex items-center gap-2"
            >
              <Trash2 size={13} /> Revoke All Active Sessions
            </button>
          )}
        </div>
      </div>

      {/* Blocked Words & Slur Filter Card */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between border-b border-white/10 pb-3 gap-3">
          <div className="flex items-center gap-2.5">
            <Ban size={16} className="text-[#eb008b]" />
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                Blocked Words &amp; Username Filter
                <InfoHint
                  label="Global Word Filter"
                  text="Applies globally across all platforms. Normalizes underscores and common leetspeak (0→o, 1→i, 3→e, 4→a, 5→s) before checking Contains vs Exact / segment rules."
                />
              </h4>
              <p className="text-[0.65rem] text-gray-400">
                Shared across all platforms. Screens usernames on signup (including underscore-stripped and leetspeak variants) and ready to reuse for chat/content moderation.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 font-mono text-[0.62rem] font-bold text-gray-300 tabular-nums">
              {activeWordCount} / {words.length} active
            </span>
            <button
              type="button"
              onClick={() => void loadWords()}
              title="Refresh blocked words"
              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300"
            >
              <RefreshCw size={13} className={loadingWords ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Add Words + Live Tester */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={handleAddWords} className="bg-black/35 border border-white/10 rounded-xl p-4 space-y-3">
            <span className="text-[0.65rem] font-extrabold uppercase tracking-wider text-white block">
              Add Blocked Term(s)
            </span>
            <textarea
              rows={2}
              disabled={!canManageModeration || addingWords}
              value={newTermsInput}
              onChange={(e) => setNewTermsInput(e.target.value)}
              placeholder="Single word or comma/newline-separated list..."
              className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none resize-none placeholder:text-gray-600 disabled:opacity-60"
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                disabled={!canManageModeration || addingWords}
                value={newTermCategory}
                onChange={(e) => setNewTermCategory(e.target.value as ModerationWordCategory)}
                className="bg-black/50 border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white outline-none disabled:opacity-60"
              >
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>

              <select
                disabled={!canManageModeration || addingWords}
                value={newTermMatchMode}
                onChange={(e) => setNewTermMatchMode(e.target.value as ModerationMatchMode)}
                className="bg-black/50 border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white outline-none disabled:opacity-60"
              >
                <option value="contains">Contains (partial)</option>
                <option value="exact">Exact / segment</option>
              </select>

              <button
                type="submit"
                disabled={!canManageModeration || addingWords || !newTermsInput.trim()}
                className="bg-[#eb008b] hover:bg-[#b500ff] text-white px-3 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40"
              >
                <Plus size={13} /> {addingWords ? 'Adding...' : 'Add Term'}
              </button>
            </div>
            <p className="text-[0.6rem] text-gray-500">
              Use <strong className="text-gray-300">Exact / segment</strong> for short words (e.g. <em>ass</em>, <em>admin</em>) so normal names like <em>classic</em> aren&apos;t blocked.
            </p>
          </form>

          <form onSubmit={handleTestText} className="bg-black/35 border border-white/10 rounded-xl p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-2.5">
              <span className="text-[0.65rem] font-extrabold uppercase tracking-wider text-white block">
                Test Username / Text Against Filter
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={testInput}
                  onChange={(e) => {
                    setTestInput(e.target.value);
                    if (testResult) setTestResult(null);
                  }}
                  placeholder="Try e.g. Cool_User99 or a_d_m_i_n..."
                  className="flex-1 min-w-0 bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none placeholder:text-gray-600"
                />
                <button
                  type="submit"
                  disabled={testingText || !testInput.trim()}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-extrabold uppercase text-white shrink-0 disabled:opacity-40"
                >
                  {testingText ? '...' : 'Check'}
                </button>
              </div>
            </div>

            {testResult ? (
              <div
                className={`rounded-xl px-3.5 py-2.5 border text-xs flex items-center gap-2 ${
                  testResult.blocked
                    ? 'bg-red-500/10 border-red-500/35 text-red-200'
                    : 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
                }`}
              >
                {testResult.blocked ? (
                  <>
                    <Ban size={14} className="shrink-0" />
                    <span>
                      <strong>Blocked</strong> by term <code className="font-mono">{testResult.match?.term}</code>{' '}
                      ({CATEGORY_LABELS[testResult.match?.category ?? 'custom']}, {testResult.match?.matchMode})
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} className="shrink-0" />
                    <span>
                      <strong>Allowed</strong> — no active blocked terms matched.
                    </span>
                  </>
                )}
              </div>
            ) : (
              <p className="text-[0.65rem] text-gray-500">
                Checks active rules including underscore stripping and basic leetspeak (e.g. 0→o, 1→i, 3→e, 4→a, 5→s).
              </p>
            )}
          </form>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 flex-1 min-w-[200px] bg-black/45 border border-white/15 rounded-xl px-3 py-2">
            <Search size={13} className="text-gray-500 shrink-0" />
            <input
              type="text"
              value={wordSearch}
              onChange={(e) => setWordSearch(e.target.value)}
              placeholder="Search blocked terms..."
              className="bg-transparent text-xs text-white w-full outline-none placeholder:text-gray-600"
            />
          </div>

          <select
            value={wordCategoryFilter}
            onChange={(e) => setWordCategoryFilter(e.target.value)}
            className="bg-black/45 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
          >
            <option value="all">All Categories ({words.length})</option>
            {ALL_CATEGORIES.map((cat) => {
              const count = words.filter((w) => w.category === cat).length;
              return (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]} ({count})
                </option>
              );
            })}
          </select>
        </div>

        {/* Words Table */}
        <div className="overflow-x-auto max-h-[420px] overflow-y-auto border border-white/10 rounded-xl">
          {filteredWords.length === 0 ? (
            <p className="text-xs text-gray-500 py-8 text-center">
              {loadingWords ? 'Loading blocked terms...' : 'No blocked terms match your filter.'}
            </p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#0d0d14] z-10 border-b border-white/10 text-[0.6rem] uppercase text-gray-400">
                <tr>
                  <th className="py-2.5 px-3">Term</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">
                    <span className="inline-flex items-center gap-1">
                      Match
                      <InfoHint
                        label="Match Mode"
                        text="'contains' blocks the term anywhere inside text/usernames; 'exact' only blocks whole words or underscore/digit-separated segments."
                      />
                    </span>
                  </th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filteredWords.map((word) => {
                  const busy = busyWordId === word.id;
                  return (
                    <tr key={word.id} className={word.isActive ? '' : 'opacity-50'}>
                      <td className="py-2 px-3 font-mono font-bold text-white">{word.term}</td>
                      <td className="py-2 px-3">
                        {canManageModeration ? (
                          <select
                            disabled={busy}
                            value={word.category}
                            onChange={(e) =>
                              void handleUpdateWord(word.id, {
                                category: e.target.value as ModerationWordCategory,
                              })
                            }
                            className={`px-2 py-1 rounded border text-[0.62rem] font-bold uppercase outline-none bg-black/50 ${CATEGORY_STYLES[word.category]}`}
                          >
                            {ALL_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat} className="bg-[#0d0d14] text-white">
                                {CATEGORY_LABELS[cat]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded border text-[0.62rem] font-bold uppercase ${CATEGORY_STYLES[word.category]}`}
                          >
                            {CATEGORY_LABELS[word.category]}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        {canManageModeration ? (
                          <select
                            disabled={busy}
                            value={word.matchMode}
                            onChange={(e) =>
                              void handleUpdateWord(word.id, {
                                matchMode: e.target.value as ModerationMatchMode,
                              })
                            }
                            className="bg-black/50 border border-white/15 rounded px-2 py-1 text-[0.62rem] font-mono text-gray-200 outline-none"
                          >
                            <option value="contains">contains</option>
                            <option value="exact">exact</option>
                          </select>
                        ) : (
                          <span className="font-mono text-[0.65rem] text-gray-300">{word.matchMode}</span>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <button
                          type="button"
                          disabled={!canManageModeration || busy}
                          onClick={() => void handleUpdateWord(word.id, { isActive: !word.isActive })}
                          className={`px-2 py-0.5 rounded-full text-[0.6rem] font-extrabold uppercase border disabled:cursor-default ${
                            word.isActive
                              ? 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]'
                              : 'bg-white/5 border-white/15 text-gray-400'
                          }`}
                        >
                          {word.isActive ? 'Active' : 'Paused'}
                        </button>
                      </td>
                      <td className="py-2 px-3 text-right">
                        {canManageModeration && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteWord(word)}
                            aria-label={`Delete ${word.term}`}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-red-300 hover:bg-red-500/15 transition-colors disabled:opacity-40"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <AdminProfileReportsPanel
        selectedPlatform={selectedPlatform}
        canManageModeration={canManageModeration}
        onNotify={onNotify}
      />

      <FloatingSaveBar
        visible={hasUnsavedAccessChanges}
        subtitle={`${selectedPlatform.toUpperCase()} Platform Access Gates`}
        saveLabel="Save Access Gates"
        savingLabel="Saving..."
        saving={savingAccess}
        onSave={handleSaveAccess}
        onCancel={handleCancelAccessChanges}
      />
    </div>
  );
}
