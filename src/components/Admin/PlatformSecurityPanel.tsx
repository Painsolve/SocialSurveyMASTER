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
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  AdminPlatformInfo,
  AdminSystemEnvStatus,
  PlatformAccessMode,
  PlatformApiKeyInfo,
  PlatformExternalKeyInfo,
} from '../../types';
import FloatingSaveBar from '../FloatingSaveBar';
import InfoHint from './InfoHint';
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

  const [externalKeys, setExternalKeys] = useState<PlatformExternalKeyInfo[]>([]);
  const [newExtLabel, setNewExtLabel] = useState('');
  const [newExtScope, setNewExtScope] = useState<'read_only' | 'read_write'>('read_only');
  const [newExtExpires, setNewExtExpires] = useState('');
  const [creatingExt, setCreatingExt] = useState(false);
  const [newlyCreatedExtSecret, setNewlyCreatedExtSecret] = useState<{ label: string; secret: string } | null>(null);
  const [copiedExtSecret, setCopiedExtSecret] = useState(false);
  const [confirmRevokeExtId, setConfirmRevokeExtId] = useState<string | null>(null);

  useEffect(() => {
    if (platform) {
      setAccessMode(platform.accessMode || 'browser_origin_fallback');
      setRequireTurnstile(Boolean(platform.requireTurnstile));
      setRateLimitRpm(Number(platform.rateLimitRpm || 120));
      setSecurityResetTick((t) => t + 1);
    }
  }, [platform]);

  const loadKeys = async () => {
    setLoadingKeys(true);
    try {
      const [list, extList] = await Promise.all([
        dataService.getPlatformApiKeys(selectedPlatform),
        dataService.getPlatformExternalKeys(selectedPlatform),
      ]);
      setKeys(list);
      setExternalKeys(extList);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load platform API keys.', 'error');
    } finally {
      setLoadingKeys(false);
    }
  };

  useEffect(() => {
    setNewlyCreatedSecret(null);
    setRotateKeyId('');
    setConfirmRevokeId(null);
    loadKeys();
  }, [selectedPlatform]);

  const activeKeys = keys.filter((k) => k.status === 'active' || k.status === 'rotating');
  const hasActiveKey = activeKeys.length > 0;

  const savedAccessMode: PlatformAccessMode = platform?.accessMode || 'browser_origin_fallback';
  const savedRequireTurnstile = Boolean(platform?.requireTurnstile);
  const savedRateLimitRpm = Number(platform?.rateLimitRpm || 120);

  const hasUnsavedPolicyChanges =
    canManageSecurity &&
    Boolean(platform) &&
    (securityScope.hasDirtyInvalid ||
      accessMode !== savedAccessMode ||
      requireTurnstile !== savedRequireTurnstile ||
      Number(rateLimitRpm) !== savedRateLimitRpm);

  const handleSavePolicy = async () => {
    if (!canManageSecurity) return;
    if (!securityScope.validateOrNotify(onNotify)) return;
    setSavingPolicy(true);
    try {
      await dataService.updatePlatformSecurity(selectedPlatform, {
        accessMode,
        requireTurnstile,
        rateLimitRpm,
      });
      await onRefreshPlatforms();
      onNotify(`Gateway policy updated for ${selectedPlatform.toUpperCase()}.`, 'success');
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
    setSecurityResetTick((t) => t + 1);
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

  const handleCreateExternalKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManageSecurity || !newExtLabel.trim()) return;
    setCreatingExt(true);
    try {
      const created = await dataService.createPlatformExternalKey(selectedPlatform, {
        label: newExtLabel.trim(),
        permissionScope: newExtScope,
        ...(newExtExpires && Number(newExtExpires) > 0 ? { expiresInDays: Number(newExtExpires) } : {}),
      });
      if (created.secret) {
        setNewlyCreatedExtSecret({
          label: created.label,
          secret: created.secret,
        });
      }
      setNewExtLabel('');
      setNewExtScope('read_only');
      setNewExtExpires('');
      await Promise.all([loadKeys(), onRefreshPlatforms()]);
      onNotify('External integration API key issued.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create external API key.', 'error');
    } finally {
      setCreatingExt(false);
    }
  };

  const handleRevokeExternalKey = async (keyId: string) => {
    if (!canManageSecurity) return;
    try {
      await dataService.revokePlatformExternalKey(selectedPlatform, keyId);
      setConfirmRevokeExtId(null);
      await Promise.all([loadKeys(), onRefreshPlatforms()]);
      onNotify('External API key revoked.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to revoke external API key.', 'error');
    }
  };

  const copyExtSecret = () => {
    if (!newlyCreatedExtSecret) return;
    navigator.clipboard.writeText(newlyCreatedExtSecret.secret);
    setCopiedExtSecret(true);
    setTimeout(() => setCopiedExtSecret(false), 2000);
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
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                <span>Environment Profile</span>
                <InfoHint
                  label="Environment Profile info"
                  text="Server APP_ENV runtime mode (dev, test, live). Live enforces production security defaults and disables non-live test helpers."
                />
              </span>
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
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                <span>Database Engine</span>
                <InfoHint
                  label="Database Engine info"
                  text="Active persistence backend (PostgreSQL via Neon or local SQLite fallback)."
                />
              </span>
              <span className="inline-block px-2 py-0.5 rounded font-mono text-xs font-extrabold uppercase bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 flex items-center gap-1.5 w-fit">
                <Database size={12} />
                {envStatus.databaseEngine === 'postgres' ? 'PostgreSQL (Neon)' : 'SQLite'}
              </span>
            </div>

            <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                <span>Dev Seed Grants</span>
                <InfoHint
                  label="Dev Seed Grants info"
                  text="Indicates whether developer test balances and seed scripts are permitted. Strictly disabled in LIVE environments."
                />
              </span>
              <span
                className={`font-mono font-extrabold text-xs uppercase ${
                  envStatus.devSeedsEnabled ? 'text-amber-300' : 'text-[#00ff88]'
                }`}
              >
                {envStatus.devSeedsEnabled ? 'Enabled (Non-Live)' : 'Strictly Disabled'}
              </span>
            </div>

            <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                <span>Database &amp; Mirror Export</span>
                <InfoHint
                  label="Mirror Export info"
                  text="Shows whether snapshot mirroring/export from the test database mirror endpoint is permitted in the current profile."
                />
              </span>
              <span className="font-mono font-bold text-white flex items-center gap-1.5">
                <Database size={13} className="text-[#00d4ff]" />
                {envStatus.databaseEngine.toUpperCase()} ·{' '}
                {envStatus.mirrorExportAllowed ? 'Export Ready' : 'Export Blocked'}
              </span>
            </div>

            <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                <span>Startup Sync State</span>
                <InfoHint
                  label="Startup Sync State info"
                  text="Reports whether startup synced live-test data from TEST_DB_MIRROR_URL or fell back to local seeding."
                />
              </span>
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
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1.5">
                <span>Access Mode</span>
                <InfoHint
                  label="Access Mode info"
                  text="Browser Origin Fallback permits direct browser SPA calls from allowed origins. Strict Gateway rejects unsigned calls and requires HMAC signatures on every request (requires an active key first: ACTIVE_KEY_REQUIRED)."
                />
              </label>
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
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1.5">
                  <span>Rate Limit (Requests / Min)</span>
                  <InfoHint
                    label="Rate Limit info"
                    text="Maximum per-minute API requests permitted for this platform tenant (10–2000 req/min) before HTTP 429 throttling kicks in."
                  />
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
                  <span className="text-xs font-bold text-gray-200 flex items-center gap-1">
                    <span>Require Turnstile</span>
                    <InfoHint
                      label="Require Turnstile info"
                      text="When enabled, authentication and sensitive endpoints verify a Cloudflare Turnstile anti-bot challenge token."
                    />
                  </span>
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
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1.5">
                  <span>Rotate Existing Key (Optional)</span>
                  <InfoHint
                    label="Rotate Key info"
                    text="Choosing an existing key marks it as 'rotating' so your proxy can transition cleanly to the new secret before revoking the old key. Leave on Fresh Key to add an independent key."
                  />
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
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1.5">
                  <span>Expires After (Days, Optional)</span>
                  <InfoHint
                    label="Key Expiry info"
                    text="Automatically invalidates the key after N days (1–365). Leave blank for a non-expiring key until manually revoked."
                  />
                </label>
                <NumericInput
                  allowEmpty
                  min={1}
                  max={365}
                  integer
                  label="Expires After (Days)"
                  disabled={!canManageSecurity}
                  value={expiresInDays.trim() === '' ? null : Number(expiresInDays)}
                  onChangeValue={(v) => setExpiresInDays(String(v))}
                  onEmpty={() => setExpiresInDays('')}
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

      {/* External Integration API Keys (Pilot / AI / Bots) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
        {/* Issue External Key */}
        <form onSubmit={handleCreateExternalKey} className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound size={15} className="text-[#00ff88]" />
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1">
                <span>Issue External Integration Key (Pilot / AI)</span>
                <InfoHint
                  label="External Integration Key info"
                  text="Static bearer / X-Api-Key tokens scoped to this platform for automation tools, bots, or external reporting clients. Shown once on creation."
                />
              </h4>
            </div>
            <span className="text-[0.6rem] font-mono text-gray-500">Static Bearer / X-Api-Key</span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">Key Label / Integration Name</label>
              <input
                required
                disabled={!canManageSecurity}
                value={newExtLabel}
                onChange={(e) => setNewExtLabel(e.target.value)}
                placeholder="e.g. Pilot AI Workspace / Discord Bot"
                className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none disabled:opacity-60"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1.5">
                  <span>Permission Scope</span>
                  <InfoHint
                    label="Permission Scope info"
                    text="Read-Only allows GET endpoints only. Read-Write permits state-changing operations within this platform's allowed integration endpoints."
                  />
                </label>
                <select
                  disabled={!canManageSecurity}
                  value={newExtScope}
                  onChange={(e) => setNewExtScope(e.target.value as 'read_only' | 'read_write')}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-bold text-white outline-none disabled:opacity-60"
                >
                  <option value="read_only">Read-Only (GET / Safe)</option>
                  <option value="read_write">Read-Write (Full Access)</option>
                </select>
              </div>

              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1.5">Expires After (Days, Optional)</label>
                <NumericInput
                  allowEmpty
                  min={1}
                  max={365}
                  integer
                  label="Expires After (Days)"
                  disabled={!canManageSecurity}
                  value={newExtExpires.trim() === '' ? null : Number(newExtExpires)}
                  onChangeValue={(v) => setNewExtExpires(String(v))}
                  onEmpty={() => setNewExtExpires('')}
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
                disabled={creatingExt || !newExtLabel.trim()}
                className="bg-[#00ff88] hover:bg-[#00cc6a] text-black px-5 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center gap-1.5 disabled:opacity-40 transition-colors"
              >
                <Plus size={14} /> {creatingExt ? 'Generating...' : 'Generate External Key'}
              </button>
            </div>
          )}
        </form>

        {/* External Keys List & One-Time Secret Reveal */}
        <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex justify-between items-center border-b border-white/10 pb-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#00ff88]">
              Active External Tokens ({externalKeys.length})
            </h4>
            <button
              type="button"
              onClick={loadKeys}
              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300"
              title="Refresh external keys"
            >
              <RefreshCw size={14} className={loadingKeys ? 'animate-spin' : ''} />
            </button>
          </div>

          {newlyCreatedExtSecret && (
            <div className="bg-[#00ff88]/10 border border-[#00ff88]/40 rounded-xl p-3 space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-[0.7rem] font-extrabold text-[#00ff88] uppercase">New Token ({newlyCreatedExtSecret.label}):</span>
                <button
                  type="button"
                  onClick={copyExtSecret}
                  className="bg-[#00ff88] text-black px-2.5 py-1 rounded text-[0.6rem] font-extrabold uppercase flex items-center gap-1"
                >
                  {copiedExtSecret ? <Check size={11} /> : <Copy size={11} />}
                  {copiedExtSecret ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="bg-black/60 border border-white/10 rounded p-2 font-mono text-[0.68rem] text-[#00ff88] break-all">
                {newlyCreatedExtSecret.secret}
              </div>
            </div>
          )}

          {externalKeys.length === 0 ? (
            <p className="text-xs text-gray-500 py-6 text-center">
              No external integration keys issued for {selectedPlatform.toUpperCase()} yet.
            </p>
          ) : (
            <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-[0.6rem] uppercase text-gray-400">
                    <th className="py-2 pr-3">Prefix</th>
                    <th className="py-2 pr-3">Label</th>
                    <th className="py-2 pr-3">Scope</th>
                    <th className="py-2 pr-3">Last Used</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {externalKeys.map((k) => (
                    <tr key={k.id}>
                      <td className="py-2.5 pr-3 font-mono text-white">{k.keyPrefix}...</td>
                      <td className="py-2.5 pr-3 font-semibold text-gray-200">{k.label}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`px-2 py-0.5 rounded border text-[0.55rem] font-extrabold uppercase ${
                          k.permissionScope === 'read_write' ? 'bg-[#eb008b]/15 text-[#eb008b] border-[#eb008b]/30' : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                        }`}>
                          {k.permissionScope}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-gray-400 text-[0.65rem]">
                        {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="py-2.5 text-right">
                        {canManageSecurity && k.status !== 'revoked' && (
                          confirmRevokeExtId === k.id ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleRevokeExternalKey(k.id)}
                                className="px-2 py-0.5 rounded bg-red-500 text-white text-[0.55rem] font-extrabold uppercase"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeExtId(null)}
                                className="px-1.5 py-0.5 rounded bg-white/10 text-gray-300 text-[0.55rem] font-bold uppercase"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeExtId(k.id)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 text-red-400 hover:bg-red-500/25 text-[0.55rem] font-bold uppercase"
                            >
                              <Trash2 size={10} /> Revoke
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Signing Reference */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-2">
        <div className="flex items-center gap-2 text-[#00d4ff]">
          <ShieldAlert size={14} />
          <span className="text-[0.65rem] font-extrabold uppercase tracking-wider flex items-center gap-1">
            <span>Gateway HMAC Header Contract</span>
            <InfoHint
              label="HMAC Header Contract info"
              text="Signing specification for Strict Gateway proxies. Each unique X-Platform-Nonce is stored in request_nonces to block replay attacks, and timestamps outside ±30s UTC are rejected."
            />
          </span>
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
        subtitle={`${selectedPlatform.toUpperCase()} Gateway & Rate Policy`}
        saveLabel="Save Gateway Policy"
        savingLabel="Saving Policy..."
        saving={savingPolicy}
        saveDisabled={accessMode === 'strict_gateway' && !hasActiveKey}
        onSave={handleSavePolicy}
        onCancel={handleCancelPolicyChanges}
      />
    </div>
  );
}
