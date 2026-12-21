import { type FormEvent, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Database,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Server,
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
  AdminSystemEnvStatus,
  PlatformAccessMode,
  PlatformApiKeyInfo,
} from '../../types';
import FloatingSaveBar from '../FloatingSaveBar';
import NumericInput, { NumericScopeProvider, useNumericValidationScope } from './NumericInput';

interface PlatformSecurityPanelProps {
  selectedPlatform: string;
  platform?: AdminPlatformInfo;
  canManageSecurity: boolean;
  envStatus?: AdminSystemEnvStatus | null;
  onRefreshEnvStatus?: () => Promise<void>;
  onRefreshPlatforms: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

export default function PlatformSecurityPanel({
  selectedPlatform,
  platform,
  canManageSecurity,
  envStatus,
  onRefreshEnvStatus,
  onRefreshPlatforms,
  onNotify,
}: PlatformSecurityPanelProps) {
  const [keys, setKeys] = useState<PlatformApiKeyInfo[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(false);

  const [accessMode, setAccessMode] = useState<PlatformAccessMode>('browser_origin_fallback');
  const [requireTurnstile, setRequireTurnstile] = useState(false);
  const [rateLimitRpm, setRateLimitRpm] = useState(120);
  const [allowRegistration, setAllowRegistration] = useState(true);
  const [allowLogin, setAllowLogin] = useState(true);
  const [confirmRevokeSessions, setConfirmRevokeSessions] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const securityScope = useNumericValidationScope();
  const [securityResetTick, setSecurityResetTick] = useState(0);

  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [rotateKeyId, setRotateKeyId] = useState<string>('');
  const [expiresInDays, setExpiresInDays] = useState<string>('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [newlyCreatedSecret, setNewlyCreatedSecret] = useState<{
    keyPrefix: string;
    label: string;
    secret: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  // Platform Maintenance state
  const [maintenance, setMaintenance] = useState<AdminPlatformMaintenanceState | null>(null);
  const [loadingMaint, setLoadingMaint] = useState(false);
  const [savingMaint, setSavingMaint] = useState(false);
  const [maintGraceMinutes, setMaintGraceMinutes] = useState(5);
  const [maintMessage, setMaintMessage] = useState('');
  const [maintTickNow, setMaintTickNow] = useState(() => Date.now());
  const [bypassSearch, setBypassSearch] = useState('');
  const [bypassCandidates, setBypassCandidates] = useState<
    Array<{ id: string; username: string; displayName: string; email: string }>
  >([]);
  const [searchingBypass, setSearchingBypass] = useState(false);

  useEffect(() => {
    if (platform) {
      setAccessMode(platform.accessMode || 'browser_origin_fallback');
      setRequireTurnstile(Boolean(platform.requireTurnstile));
      setRateLimitRpm(Number(platform.rateLimitRpm || 120));
      setAllowRegistration(platform.allowRegistration !== false);
      setAllowLogin(platform.allowLogin !== false);
      setSecurityResetTick((t) => t + 1);
    }
  }, [platform]);

  const loadKeys = async () => {
    setLoadingKeys(true);
    try {
      const list = await dataService.getPlatformApiKeys(selectedPlatform);
      setKeys(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load platform API keys.', 'error');
    } finally {
      setLoadingKeys(false);
    }
  };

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

  useEffect(() => {
    setNewlyCreatedSecret(null);
    setRotateKeyId('');
    setConfirmRevokeId(null);
    setConfirmRevokeSessions(false);
    setBypassSearch('');
    setBypassCandidates([]);
    loadKeys();
    loadMaintenance();
  }, [selectedPlatform]);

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
    if (!canManageSecurity) return;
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
            displayName: String(u.displayName || u.username),
            email: String(u.email),
          }))
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to search users.', 'error');
    } finally {
      setSearchingBypass(false);
    }
  };

  const activeKeys = keys.filter((k) => k.status === 'active' || k.status === 'rotating');
  const hasActiveKey = activeKeys.length > 0;

  const savedAccessMode: PlatformAccessMode = platform?.accessMode || 'browser_origin_fallback';
  const savedRequireTurnstile = Boolean(platform?.requireTurnstile);
  const savedRateLimitRpm = Number(platform?.rateLimitRpm || 120);
  const savedAllowRegistration = platform?.allowRegistration !== false;
  const savedAllowLogin = platform?.allowLogin !== false;

  const hasUnsavedPolicyChanges =
    canManageSecurity &&
    Boolean(platform) &&
    (securityScope.hasDirtyInvalid ||
      accessMode !== savedAccessMode ||
      requireTurnstile !== savedRequireTurnstile ||
      Number(rateLimitRpm) !== savedRateLimitRpm ||
      allowRegistration !== savedAllowRegistration ||
      allowLogin !== savedAllowLogin);

  const handleSavePolicy = async () => {
    if (!canManageSecurity) return;
    if (!securityScope.validateOrNotify(onNotify)) return;
    setSavingPolicy(true);
    try {
      await dataService.updatePlatformSecurity(selectedPlatform, {
        accessMode,
        requireTurnstile,
        rateLimitRpm,
        allowRegistration,
        allowLogin,
      });
      await onRefreshPlatforms();
      onNotify(`Access & gateway policy updated for ${selectedPlatform.toUpperCase()}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update security policy.', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleCancelPolicyChanges = () => {
    setAccessMode(savedAccessMode);
    setRequireTurnstile(savedRequireTurnstile);
    setRateLimitRpm(savedRateLimitRpm);
    setAllowRegistration(savedAllowRegistration);
    setAllowLogin(savedAllowLogin);
    setSecurityResetTick((t) => t + 1);
  };

  const handleRevokeAllSessions = async () => {
    if (!canManageSecurity) return;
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

  const handleCreateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManageSecurity || !newKeyLabel.trim()) return;
    setCreatingKey(true);
    try {
      const created = await dataService.createPlatformApiKey(selectedPlatform, {
        label: newKeyLabel.trim(),
        ...(rotateKeyId ? { rotateKeyId } : {}),
        ...(expiresInDays && Number(expiresInDays) > 0 ? { expiresInDays: Number(expiresInDays) } : {}),
      });
      if (created.secret) {
        setNewlyCreatedSecret({
          keyPrefix: created.keyPrefix,
          label: created.label,
          secret: created.secret,
        });
      }
      setNewKeyLabel('');
      setRotateKeyId('');
      setExpiresInDays('');
      await Promise.all([loadKeys(), onRefreshPlatforms()]);
      onNotify('Platform API key issued.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create API key.', 'error');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    if (!canManageSecurity) return;
    try {
      await dataService.revokePlatformApiKey(selectedPlatform, keyId);
      setConfirmRevokeId(null);
      await Promise.all([loadKeys(), onRefreshPlatforms()]);
      onNotify('Platform API key revoked.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to revoke API key.', 'error');
    }
  };

  const copySecret = () => {
    if (!newlyCreatedSecret) return;
    navigator.clipboard.writeText(newlyCreatedSecret.secret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 flex flex-wrap justify-between items-start gap-4">
        <div>
          <span className="text-[0.6rem] font-extrabold uppercase tracking-widest text-[#00d4ff] block mb-1">
            Platform Gateway Authentication · {selectedPlatform.toUpperCase()}
          </span>
          <h3 className="text-base font-extrabold uppercase text-white">
            Gateway Mode, Anti-Bot & HMAC API Keys
          </h3>
          <p className="text-xs text-gray-400 mt-1 max-w-2xl">
            Enforce cryptographic server-to-server gateway signing so raw HTTP tools cannot impersonate platforms once detached behind an edge proxy or BFF.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase border ${
              platform?.accessMode === 'strict_gateway'
                ? 'bg-[#00ff88]/15 border-[#00ff88]/40 text-[#00ff88]'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
            }`}
          >
            {platform?.accessMode === 'strict_gateway' ? 'Strict Gateway Active' : 'Origin Fallback Active'}
          </span>
          {!canManageSecurity && (
            <span className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[0.65rem] font-bold uppercase text-gray-400">
              Read-Only (Super Admin Only)
            </span>
          )}
        </div>
      </div>

      {/* Staff-Only Runtime Environment & Test-DB Mirror Sync Status */}
      {envStatus && (
        <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2.5">
              <Server size={16} className="text-[#00d4ff]" />
              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">
                  Runtime Environment &amp; Test-DB Mirror Sync
                </h4>
                <p className="text-[0.68rem] text-gray-400">
                  Live profile guards (`APP_ENV`) and SQLite startup mirror/fallback telemetry.
                </p>
              </div>
            </div>
            {onRefreshEnvStatus && (
              <button
                type="button"
                onClick={() => void onRefreshEnvStatus()}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold uppercase text-gray-200 flex items-center gap-1.5"
              >
                <RefreshCw size={13} /> Refresh Status
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Environment Profile</span>
              <span
                className={`inline-block px-2 py-0.5 rounded font-mono text-xs font-extrabold uppercase border ${
                  envStatus.appEnv === 'live'
                    ? 'bg-[#00ff88]/15 border-[#00ff88]/40 text-[#00ff88]'
                    : envStatus.appEnv === 'test'
                      ? 'bg-[#00d4ff]/15 border-[#00d4ff]/40 text-[#00d4ff]'
                      : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                }`}
              >
                APP_ENV={envStatus.appEnv.toUpperCase()}
              </span>
            </div>

            <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Database Engine</span>
              <span className="inline-block px-2 py-0.5 rounded font-mono text-xs font-extrabold uppercase bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 flex items-center gap-1.5 w-fit">
                <Database size={12} />
                {envStatus.databaseEngine === 'postgres' ? 'PostgreSQL (Neon)' : 'SQLite'}
              </span>
            </div>

            <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Dev Seed Grants</span>
              <span
                className={`font-mono font-extrabold text-xs uppercase ${
                  envStatus.devSeedsEnabled ? 'text-amber-300' : 'text-[#00ff88]'
                }`}
              >
                {envStatus.devSeedsEnabled ? 'Enabled (Non-Live)' : 'Strictly Disabled'}
              </span>
            </div>

            <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Database &amp; Mirror Export</span>
              <span className="font-mono font-bold text-white flex items-center gap-1.5">
                <Database size={13} className="text-[#00d4ff]" />
                {envStatus.databaseEngine.toUpperCase()} ·{' '}
                {envStatus.mirrorExportAllowed ? 'Export Ready' : 'Export Blocked'}
              </span>
            </div>

            <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Startup Sync State</span>
              <span
                className={`font-mono font-extrabold text-xs uppercase ${
                  envStatus.mirrorStatus.state === 'synced_from_test'
                    ? 'text-[#00ff88]'
                    : envStatus.mirrorStatus.state === 'fallback_local_seed'
                      ? 'text-amber-300'
                      : 'text-gray-300'
                }`}
              >
                {envStatus.mirrorStatus.state.replace(/_/g, ' ')}
              </span>
            </div>
          </div>

          <div className="bg-black/35 border border-white/10 rounded-xl p-3 text-[0.7rem] text-gray-300 flex flex-wrap items-center justify-between gap-2">
            <span>{envStatus.mirrorStatus.note}</span>
            <span className="font-mono tabular-nums text-[0.65rem] text-gray-400">
              {envStatus.mirrorStatus.tablesSynced > 0
                ? `${envStatus.mirrorStatus.tablesSynced} tables · ${envStatus.mirrorStatus.rowsSynced.toLocaleString()} rows mirrored`
                : envStatus.mirrorConfig.targetHost
                  ? `Target: ${envStatus.mirrorConfig.targetHost}`
                  : 'No TEST_DB_MIRROR_URL configured'}
            </span>
          </div>
        </div>
      )}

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
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Platform Maintenance Mode ({selectedPlatform.toUpperCase()})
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
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">
                  Grace Period (min)
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  disabled={!canManageSecurity || savingMaint || Boolean(maintenance?.enabled)}
                  value={maintGraceMinutes}
                  onChange={(e) => setMaintGraceMinutes(Math.max(0, Math.min(60, Math.trunc(Number(e.target.value) || 0))))}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-mono font-bold text-white outline-none disabled:opacity-60"
                />
                <p className="text-[0.6rem] text-gray-500 mt-1">0 = instant active</p>
              </div>

              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">
                  Optional Message (Landing &amp; In-App)
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  disabled={!canManageSecurity || savingMaint}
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
                  disabled={!canManageSecurity || savingMaint}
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
                    disabled={!canManageSecurity || savingMaint}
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
                      disabled={!canManageSecurity || savingMaint}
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
                    disabled={!canManageSecurity || savingMaint}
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

          {/* Bypass Users Picker (kept inside Maintenance card per design) */}
          <div className="bg-black/35 border border-white/10 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.65rem] font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-[#00d4ff]" /> Maintenance Bypass Users
              </span>
              <span className="text-[0.6rem] font-mono tabular-nums text-gray-400">
                {maintenance?.bypassUsers.length ?? 0} allowed
              </span>
            </div>
            <p className="text-[0.65rem] text-gray-400">
              Approved testers and QA accounts can sign in and use {selectedPlatform.toUpperCase()} normally while maintenance is active.
            </p>

            {canManageSecurity && (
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
                    {canManageSecurity && (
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

      {/* Access Controls & Emergency Killswitch Card */}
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
          {/* Allow Registrations */}
          <div className="bg-black/40 border border-white/10 rounded-xl p-4 flex flex-col justify-between space-y-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase text-white">New Registrations</span>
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
                disabled={!canManageSecurity}
                checked={allowRegistration}
                onChange={(e) => setAllowRegistration(e.target.checked)}
                className="accent-[#00ff88]"
              />
              <span className="text-xs font-bold text-gray-300">Allow New User Signups</span>
            </label>
          </div>

          {/* Allow Logins */}
          <div className="bg-black/40 border border-white/10 rounded-xl p-4 flex flex-col justify-between space-y-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase text-white">User Logins</span>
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
                disabled={!canManageSecurity}
                checked={allowLogin}
                onChange={(e) => setAllowLogin(e.target.checked)}
                className="accent-[#00d4ff]"
              />
              <span className="text-xs font-bold text-gray-300">Allow User Sign-Ins</span>
            </label>
          </div>
        </div>

        {/* Emergency Killswitch Action */}
        <div className="bg-red-500/10 border border-red-500/25 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-red-400 font-extrabold text-xs uppercase tracking-wider">
              <ShieldAlert size={15} /> Emergency Session Killswitch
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
              disabled={!canManageSecurity}
              onClick={() => setConfirmRevokeSessions(true)}
              className="px-4 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-300 text-xs font-extrabold uppercase tracking-wider transition-colors shrink-0 disabled:opacity-50 flex items-center gap-2"
            >
              <Trash2 size={13} /> Revoke All Active Sessions
            </button>
          )}
        </div>
      </div>

      {/* Policy & New Key Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Gateway Access Policy */}
        <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <Lock size={15} className="text-[#00d4ff]" />
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">Access & Rate Policy</h4>
            </div>
            <span className="text-[0.6rem] font-mono tabular-nums text-gray-400">
              {activeKeys.length} Active Key{activeKeys.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">Access Mode</label>
              <select
                disabled={!canManageSecurity}
                value={accessMode}
                onChange={(e) => setAccessMode(e.target.value as PlatformAccessMode)}
                className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2.5 text-xs font-bold text-white outline-none disabled:opacity-60"
              >
                <option value="browser_origin_fallback">
                  Browser Origin Fallback (Preview & Dev SPA)
                </option>
                <option value="strict_gateway" disabled={!hasActiveKey && accessMode !== 'strict_gateway'}>
                  Strict Gateway (HMAC Signature Required)
                </option>
              </select>
              {!hasActiveKey && (
                <p className="mt-1.5 text-[0.65rem] text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle size={12} />
                  <span>Issue at least one active platform API key before enabling Strict Gateway (`ACTIVE_KEY_REQUIRED`).</span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <NumericScopeProvider scope={securityScope}>
              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">
                  Rate Limit (Requests / Min)
                </label>
                <NumericInput
                  min={10}
                  max={2000}
                  label="Rate Limit (Requests / Min)"
                  resetToken={`${selectedPlatform}-${securityResetTick}`}
                  disabled={!canManageSecurity}
                  value={rateLimitRpm}
                  onChangeValue={setRateLimitRpm}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-mono tabular-nums text-white outline-none disabled:opacity-60"
                />
              </div>
              </NumericScopeProvider>

              <div className="flex flex-col justify-end">
                <label className="flex items-center gap-2.5 bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canManageSecurity}
                    checked={requireTurnstile}
                    onChange={(e) => setRequireTurnstile(e.target.checked)}
                    className="accent-[#00d4ff]"
                  />
                  <span className="text-xs font-bold text-gray-200">Require Turnstile</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Issue / Rotate API Key */}
        <form onSubmit={handleCreateKey} className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound size={15} className="text-[#eb008b]" />
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">Issue or Rotate Gateway Key</h4>
            </div>
            <span className="text-[0.6rem] font-mono text-gray-500">AES-256-GCM Protected</span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">Key Label</label>
              <input
                required
                disabled={!canManageSecurity}
                value={newKeyLabel}
                onChange={(e) => setNewKeyLabel(e.target.value)}
                placeholder="e.g. Production Edge BFF / Discord Bot"
                className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none disabled:opacity-60"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">
                  Rotate Existing Key (Optional)
                </label>
                <select
                  disabled={!canManageSecurity}
                  value={rotateKeyId}
                  onChange={(e) => setRotateKeyId(e.target.value)}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none disabled:opacity-60"
                >
                  <option value="">None (Fresh Key)</option>
                  {activeKeys
                    .filter((k) => k.status === 'active')
                    .map((k) => (
                      <option key={k.id} value={k.id}>
                        Rotate {k.keyPrefix}... ({k.label})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">
                  Expires After (Days, Optional)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  disabled={!canManageSecurity}
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                  placeholder="Never"
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-mono tabular-nums text-white outline-none disabled:opacity-60"
                />
              </div>
            </div>
          </div>

          {canManageSecurity && (
            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={creatingKey || !newKeyLabel.trim()}
                className="bg-[#eb008b] hover:bg-[#b500ff] text-white px-5 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center gap-1.5 disabled:opacity-40 transition-colors"
              >
                <Plus size={14} /> {creatingKey ? 'Generating...' : rotateKeyId ? 'Rotate Key' : 'Generate Key'}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* One-time Secret Reveal Banner */}
      {newlyCreatedSecret && (
        <div className="bg-[#00ff88]/10 border border-[#00ff88]/40 rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="flex items-center gap-2 text-[#00ff88]">
              <ShieldCheck size={16} />
              <span className="text-xs font-extrabold uppercase tracking-wider">
                One-Time Gateway Secret ({newlyCreatedSecret.label})
              </span>
            </div>
            <button
              type="button"
              onClick={copySecret}
              className="bg-[#00ff88] text-black px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase flex items-center gap-1.5"
            >
              {copiedSecret ? <Check size={12} /> : <Copy size={12} />}
              {copiedSecret ? 'Copied' : 'Copy Secret'}
            </button>
          </div>
          <p className="text-xs text-gray-300">
            Store this secret in your platform proxy or BFF environment now. It will never be displayed again.
          </p>
          <div className="bg-black/60 border border-white/10 rounded-xl p-3 font-mono text-xs text-[#00ff88] break-all">
            {newlyCreatedSecret.secret}
          </div>
        </div>
      )}

      {/* Registered Keys Table */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-3">
        <div className="flex justify-between items-center">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#00d4ff]">
            Registered Platform Keys ({keys.length})
          </h4>
          <button
            type="button"
            onClick={loadKeys}
            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300"
            title="Refresh keys"
          >
            <RefreshCw size={14} className={loadingKeys ? 'animate-spin' : ''} />
          </button>
        </div>

        {keys.length === 0 ? (
          <p className="text-xs text-gray-500 py-6 text-center">
            No gateway API keys issued for {selectedPlatform.toUpperCase()} yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[0.6rem] uppercase text-gray-400">
                  <th className="py-2 pr-4">Key Prefix</th>
                  <th className="py-2 pr-4">Label</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Last Used</th>
                  <th className="py-2 pr-4">Expires</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {keys.map((k) => {
                  const statusTone =
                    k.status === 'active'
                      ? 'bg-[#00ff88]/15 text-[#00ff88] border-[#00ff88]/30'
                      : k.status === 'rotating'
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        : 'bg-red-500/15 text-red-400 border-red-500/30';
                  return (
                    <tr key={k.id}>
                      <td className="py-3 pr-4 font-mono tabular-nums text-white">{k.keyPrefix}...</td>
                      <td className="py-3 pr-4 font-semibold text-gray-200">{k.label}</td>
                      <td className="py-3 pr-4">
                        <span className={`px-2 py-0.5 rounded border text-[0.6rem] font-extrabold uppercase ${statusTone}`}>
                          {k.status}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums text-gray-400">
                        {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums text-gray-400">
                        {k.expiresAt ? new Date(k.expiresAt).toLocaleDateString() : 'Never'}
                      </td>
                      <td className="py-3 text-right">
                        {canManageSecurity && k.status !== 'revoked' && (
                          confirmRevokeId === k.id ? (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleRevokeKey(k.id)}
                                className="px-2.5 py-1 rounded bg-red-500 text-white text-[0.6rem] font-extrabold uppercase"
                              >
                                Confirm Revoke
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeId(null)}
                                className="px-2 py-1 rounded bg-white/10 text-gray-300 text-[0.6rem] font-bold uppercase"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(k.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 text-[0.6rem] font-bold uppercase"
                            >
                              <Trash2 size={12} /> Revoke
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Signing Reference */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-2">
        <div className="flex items-center gap-2 text-[#00d4ff]">
          <ShieldAlert size={14} />
          <span className="text-[0.65rem] font-extrabold uppercase tracking-wider">Gateway HMAC Header Contract</span>
        </div>
        <p className="text-xs text-gray-400">
          When <code className="text-gray-200">strict_gateway</code> is enabled, every request through your BFF/Edge proxy must include a fresh nonce (replays blocked via <code className="text-gray-200">request_nonces</code>) and a ±30s UTC signature:
        </p>
        <pre className="bg-black/60 border border-white/10 rounded-xl p-3 text-[0.7rem] font-mono text-gray-300 overflow-x-auto">
{`X-Platform-Key-Id: <keyPrefix>
X-Platform-Timestamp: <unix_seconds>
X-Platform-Nonce: <uuid_v4>
X-Platform-Signature: HMAC_SHA256(secret, "{METHOD}\\n{originalUrl}\\n{timestamp}\\n{nonce}\\n{sha256_hex(rawBody)}")`}
        </pre>
      </div>

      <FloatingSaveBar
        visible={hasUnsavedPolicyChanges}
        subtitle={`${selectedPlatform.toUpperCase()} Access Gates, Gateway & Rate Policy`}
        saveLabel="Save Access & Policy"
        savingLabel="Saving Policy..."
        saving={savingPolicy}
        saveDisabled={accessMode === 'strict_gateway' && !hasActiveKey}
        onSave={handleSavePolicy}
        onCancel={handleCancelPolicyChanges}
      />
    </div>
  );
}
