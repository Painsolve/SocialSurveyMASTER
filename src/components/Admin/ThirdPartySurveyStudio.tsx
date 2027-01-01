import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
} from 'lucide-react';
import MobileTileDropdown from '../Common/MobileTileDropdown';
import { dataService } from '../../services/dataService';
import InfoHint from './InfoHint';
import NumericInput, { NumericScopeProvider, useNumericValidationScope } from './NumericInput';
import type {
  AdminPlatformInfo,
  AdminPostbackEventRecord,
  AdminThirdPartyProviderSnapshot,
  AdminThirdPartySurveysOverview,
  DisplayType,
  FeatureSettings,
  StaffRole,
  ThirdPartyProviderId,
} from '../../types';

interface ThirdPartySurveyStudioProps {
  platforms: AdminPlatformInfo[];
  selectedPlatform: string;
  staffRole: StaffRole;
  onSelectPlatform: (platformId: string) => void;
  onNotify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const STATUS_FILTER_GROUPS: Array<{ id: string; label: string; statuses: string[] }> = [
  { id: 'all', label: 'All', statuses: [] },
  { id: 'credited', label: 'Credited', statuses: ['credited'] },
  {
    id: 'screenouts',
    label: 'Screen-Outs',
    statuses: ['screenout_credited', 'screenout_platform_credited', 'screenout_logged'],
  },
  { id: 'reversals', label: 'Reversals', statuses: ['reversed', 'reversed_partial', 'reversal_no_original'] },
  { id: 'rejected_signature', label: 'Rejected', statuses: ['rejected_signature'] },
  { id: 'ignored_status', label: 'Ignored', statuses: ['ignored_status'] },
];

function formatGateLabel(type?: DisplayType): string {
  if (type === 'hidden') return 'Hidden';
  if (type === 'disabled') return 'Disabled';
  return 'Displayed';
}

function formatGateColor(type?: DisplayType): string {
  if (type === 'hidden') return 'text-gray-400';
  if (type === 'disabled') return 'text-amber-300';
  return 'text-emerald-400';
}

function formatXpSourceLabel(source: AdminThirdPartyProviderSnapshot['xp']['source']): string {
  switch (source) {
    case 'platform_provider':
      return 'Platform provider override';
    case 'platform_master':
      return 'Synced to platform master';
    case 'global_provider':
      return 'Global provider override';
    default:
      return 'Synced to global master';
  }
}

function formatPostbackStatus(status: string): { label: string; color: string } {
  switch (status) {
    case 'credited':
      return { label: 'Credited', color: 'text-emerald-400' };
    case 'screenout_credited':
      return { label: 'Screen-out (user)', color: 'text-cyan-300' };
    case 'screenout_platform_credited':
      return { label: 'Screen-out (platform)', color: 'text-cyan-300' };
    case 'screenout_logged':
      return { label: 'Screen-out (logged)', color: 'text-gray-300' };
    case 'reversed':
      return { label: 'Reversed', color: 'text-rose-400' };
    case 'reversed_partial':
      return { label: 'Reversed (partial)', color: 'text-amber-300' };
    case 'reversal_no_original':
      return { label: 'Reversal (no match)', color: 'text-amber-300' };
    case 'rejected_signature':
      return { label: 'Rejected signature', color: 'text-rose-400' };
    default:
      return { label: status.replace(/_/g, ' '), color: 'text-gray-400' };
  }
}

export default function ThirdPartySurveyStudio({
  platforms,
  selectedPlatform,
  staffRole,
  onSelectPlatform,
  onNotify,
}: ThirdPartySurveyStudioProps) {
  const [scope, setScope] = useState<'global' | string>(staffRole === 'super_admin' ? 'global' : selectedPlatform);
  const [overview, setOverview] = useState<AdminThirdPartySurveysOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Selected provider editor
  const [selectedProviderId, setSelectedProviderId] = useState<ThirdPartyProviderId>('cpx');
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Master draft state
  const [masterGateDraft, setMasterGateDraft] = useState<FeatureSettings>({ type: 'display' });
  const [masterGateOverridden, setMasterGateOverridden] = useState(false);
  const [masterSuccessXp, setMasterSuccessXp] = useState<number>(25);
  const [masterScreenoutXp, setMasterScreenoutXp] = useState<number>(5);
  const [masterXpOverridden, setMasterXpOverridden] = useState(false);

  // Selected provider draft state
  const [provGateDraft, setProvGateDraft] = useState<FeatureSettings>({ type: 'display' });
  const [provGateOverridden, setProvGateOverridden] = useState(false);
  const [provSuccessXp, setProvSuccessXp] = useState<number>(25);
  const [provScreenoutXp, setProvScreenoutXp] = useState<number>(5);
  const [provXpOverridden, setProvXpOverridden] = useState(false);

  const masterScope = useNumericValidationScope();
  const providerScope = useNumericValidationScope();
  const [masterResetTick, setMasterResetTick] = useState(0);
  const [providerResetTick, setProviderResetTick] = useState(0);

  // Postback log state
  const [logItems, setLogItems] = useState<AdminPostbackEventRecord[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [logLoading, setLogLoading] = useState(true);
  const [logError, setLogError] = useState<string | null>(null);
  const [logProviderFilter, setLogProviderFilter] = useState<string>('all');
  const [logStatusFilter, setLogStatusFilter] = useState<string>('all');
  const [logSearch, setLogSearch] = useState<string>('');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  const isGlobal = scope === 'global';
  const canEditScope = isGlobal
    ? staffRole === 'super_admin'
    : staffRole === 'super_admin' || staffRole === 'platform_admin' || staffRole === 'maintainer';

  const hydrateMasterDraft = useCallback((data: AdminThirdPartySurveysOverview) => {
    const globalMode = data.scope === 'global';
    setMasterGateDraft(
      globalMode ? { ...data.masterGate.globalValue } : { ...(data.masterGate.platformOverride ?? data.masterGate.globalValue) }
    );
    setMasterGateOverridden(!globalMode && data.masterGate.platformOverride !== null);
    setMasterSuccessXp(
      globalMode ? data.masterXp.globalValue.successXp : (data.masterXp.platformOverride?.successXp ?? data.masterXp.effective.successXp)
    );
    setMasterScreenoutXp(
      globalMode
        ? data.masterXp.globalValue.screenoutXp
        : (data.masterXp.platformOverride?.screenoutXp ?? data.masterXp.effective.screenoutXp)
    );
    setMasterXpOverridden(!globalMode && data.masterXp.platformOverride !== null);
    setMasterResetTick((t) => t + 1);
  }, []);

  const hydrateProviderDraft = useCallback((data: AdminThirdPartySurveysOverview, providerId: ThirdPartyProviderId) => {
    const prov = data.providers.find((p) => p.id === providerId) ?? data.providers[0];
    if (!prov) return;
    const globalMode = data.scope === 'global';
    setProvGateDraft(globalMode ? { ...prov.gate.globalValue } : { ...(prov.gate.platformOverride ?? prov.gate.globalValue) });
    setProvGateOverridden(!globalMode && prov.gate.platformOverride !== null);

    const hasOverrideInScope = globalMode ? prov.xp.hasGlobalProviderOverride : prov.xp.hasPlatformProviderOverride;
    const scopedOverride = globalMode ? prov.xp.globalProviderOverride : prov.xp.platformProviderOverride;
    setProvXpOverridden(hasOverrideInScope);
    setProvSuccessXp(scopedOverride?.successXp ?? prov.xp.effective.successXp);
    setProvScreenoutXp(scopedOverride?.screenoutXp ?? prov.xp.effective.screenoutXp);
    setProviderResetTick((t) => t + 1);
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await dataService.getAdminThirdPartyOverview(scope);
      setOverview(data);
      hydrateMasterDraft(data);
      hydrateProviderDraft(data, selectedProviderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load 3P Surveys overview.');
    } finally {
      setLoading(false);
    }
  }, [scope, selectedProviderId, hydrateMasterDraft, hydrateProviderDraft]);

  const loadPostbacks = useCallback(async () => {
    setLogLoading(true);
    setLogError(null);
    try {
      const statusGroup = STATUS_FILTER_GROUPS.find((g) => g.id === logStatusFilter);
      const queryStatus =
        statusGroup && statusGroup.statuses.length === 1 ? statusGroup.statuses[0] : 'all';
      const resp = await dataService.getAdminPostbackEvents({
        platformId: isGlobal ? 'all' : scope,
        provider: logProviderFilter,
        status: queryStatus,
        search: logSearch.trim() || undefined,
        limit: 50,
      });
      // Client-filter multi-status groups (Screen-Outs, Reversals) cleanly
      const filteredItems =
        statusGroup && statusGroup.statuses.length > 1
          ? resp.items.filter((item) => statusGroup.statuses.includes(item.processingStatus))
          : resp.items;
      setLogItems(filteredItems);
      setLogTotal(statusGroup && statusGroup.statuses.length > 1 ? filteredItems.length : resp.total);
    } catch (err) {
      setLogError(err instanceof Error ? err.message : 'Failed to load postback events.');
    } finally {
      setLogLoading(false);
    }
  }, [isGlobal, scope, logProviderFilter, logStatusFilter, logSearch]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadPostbacks();
  }, [loadPostbacks]);

  useEffect(() => {
    if (overview) {
      hydrateProviderDraft(overview, selectedProviderId);
    }
  }, [selectedProviderId, overview, hydrateProviderDraft]);

  const handleScopeChange = (nextScope: string) => {
    setScope(nextScope);
    if (nextScope !== 'global') {
      onSelectPlatform(nextScope);
    }
    setExpandedRowId(null);
  };

  const handleSaveMaster = async () => {
    if (!canEditScope || !overview) return;
    if ((isGlobal || masterXpOverridden) && !masterScope.validateOrNotify(onNotify)) return;
    setSaving(true);
    try {
      const updated = await dataService.updateAdminThirdPartyConfig({
        scope,
        masterGate: isGlobal || masterGateOverridden ? masterGateDraft : null,
        masterXp:
          isGlobal || masterXpOverridden
            ? {
                successXp: Math.max(0, Math.round(masterSuccessXp || 0)),
                screenoutXp: Math.max(0, Math.round(masterScreenoutXp || 0)),
              }
            : null,
      });
      setOverview(updated);
      hydrateMasterDraft(updated);
      hydrateProviderDraft(updated, selectedProviderId);
      onNotify(isGlobal ? 'Global 3P master settings saved.' : `${scope.toUpperCase()} 3P master settings saved.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save master 3P settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetMasterGate = async () => {
    if (!canEditScope || isGlobal) return;
    setSaving(true);
    try {
      const updated = await dataService.updateAdminThirdPartyConfig({ scope, masterGate: null });
      setOverview(updated);
      hydrateMasterDraft(updated);
      onNotify('Master 3P visibility reset to Global Sync.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset master gate.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetMasterXp = async () => {
    if (!canEditScope || isGlobal) return;
    setSaving(true);
    try {
      const updated = await dataService.updateAdminThirdPartyConfig({ scope, masterXp: null });
      setOverview(updated);
      hydrateMasterDraft(updated);
      hydrateProviderDraft(updated, selectedProviderId);
      onNotify('Master 3P XP reset to Global Sync.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset master XP.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProvider = async () => {
    if (!canEditScope || !overview) return;
    if (provXpOverridden && !providerScope.validateOrNotify(onNotify)) return;
    setSaving(true);
    try {
      const updated = await dataService.updateAdminThirdPartyConfig({
        scope,
        providers: {
          [selectedProviderId]: {
            gate: isGlobal || provGateOverridden ? provGateDraft : null,
            xp: provXpOverridden
              ? {
                  successXp: Math.max(0, Math.round(provSuccessXp || 0)),
                  screenoutXp: Math.max(0, Math.round(provScreenoutXp || 0)),
                }
              : null,
          },
        },
      });
      setOverview(updated);
      hydrateProviderDraft(updated, selectedProviderId);
      onNotify(`${selectedProvider?.name ?? selectedProviderId.toUpperCase()} settings saved.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save provider settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetProviderGate = async () => {
    if (!canEditScope || isGlobal) return;
    setSaving(true);
    try {
      const updated = await dataService.updateAdminThirdPartyConfig({
        scope,
        providers: { [selectedProviderId]: { gate: null } },
      });
      setOverview(updated);
      hydrateProviderDraft(updated, selectedProviderId);
      onNotify('Provider visibility reset to Global Sync.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset provider visibility.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetProviderXp = async () => {
    if (!canEditScope) return;
    setSaving(true);
    try {
      const updated = await dataService.updateAdminThirdPartyConfig({
        scope,
        providers: { [selectedProviderId]: { xp: null } },
      });
      setOverview(updated);
      hydrateProviderDraft(updated, selectedProviderId);
      onNotify('Provider XP reset to Master sync.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset provider XP.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      onNotify('Callback URL copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      onNotify('Could not copy automatically — please select and copy the URL.', 'error');
    }
  };

  const selectedProvider = overview?.providers.find((p) => p.id === selectedProviderId) ?? overview?.providers[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Header & Scope Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <h2 className="text-xl font-extrabold text-white tracking-tight">Third-Party Surveys</h2>
          <p className="text-xs text-gray-400 mt-1">
            Master display gate, Master-to-Provider XP sync, callback setup, and recent postback logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-white/5 border border-white/10 rounded-lg">
            <button
              type="button"
              onClick={() => handleScopeChange('global')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isGlobal ? 'bg-[#00d4ff]/20 text-[#00d4ff]' : 'text-gray-400 hover:text-white'
              }`}
            >
              Global Defaults
            </button>
            {platforms.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleScopeChange(p.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  scope === p.id ? 'bg-[#00d4ff]/20 text-[#00d4ff]' : 'text-gray-400 hover:text-white'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              void loadOverview();
              void loadPostbacks();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-xs font-semibold text-gray-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw size={13} className={loading || logLoading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-4">
          <span className="text-xs text-rose-200">{error}</span>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 text-xs font-semibold text-rose-100 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !overview ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-40 rounded-xl bg-white/5 border border-white/10 animate-pulse" />
          <div className="h-40 rounded-xl bg-white/5 border border-white/10 animate-pulse" />
        </div>
      ) : overview ? (
        <>
          {/* Master Controls (Single-level elevation, hairline divider) */}
          <section className="rounded-xl bg-[#0b0b12] border border-white/10 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-white">
                  Master 3P Controls ({isGlobal ? 'Global' : overview.platformName ?? scope.toUpperCase()})
                </h3>
                <span className="text-xs text-gray-500">·</span>
                <span className="text-xs text-gray-400">
                  {canEditScope ? 'Applies across all synced providers unless overridden' : 'Read-only for your role'}
                </span>
              </div>
              {canEditScope && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveMaster()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#00d4ff] text-black text-xs font-bold hover:brightness-110 disabled:opacity-50 transition-all whitespace-nowrap shrink-0"
                >
                  <Save size={13} />
                  {saving ? 'Saving...' : 'Save Master Settings'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-white/10">
              {/* Master Display Gate */}
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-gray-200 inline-flex items-center gap-1.5">
                    Overall Section Visibility (feature.3p_surveys)
                    <InfoHint
                      label="Master 3P Visibility Gate"
                      text="Controls the entire 3rd-Party Surveys card/tab for members. 'Disabled' shows the lock banner with your unlock requirement; 'Hidden' removes it completely."
                    />
                  </span>
                  {!isGlobal && canEditScope && (
                    masterGateOverridden ? (
                      <button
                        type="button"
                        onClick={() => void handleResetMasterGate()}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-rose-300 hover:text-rose-200 whitespace-nowrap shrink-0"
                      >
                        <RotateCcw size={12} />
                        Reset to global
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setMasterGateOverridden(true);
                          setMasterGateDraft({ ...overview.masterGate.globalValue });
                        }}
                        className="text-xs font-semibold text-[#00d4ff] hover:underline whitespace-nowrap shrink-0"
                      >
                        Override ({formatGateLabel(overview.masterGate.globalValue.type)})
                      </button>
                    )
                  )}
                </div>

                {isGlobal || masterGateOverridden ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      {(['display', 'disabled', 'hidden'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          disabled={!canEditScope}
                          onClick={() => setMasterGateDraft((prev) => ({ ...prev, type: mode }))}
                          className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                            masterGateDraft.type === mode
                              ? 'bg-white/12 border-[#00d4ff]/60 text-white'
                              : 'bg-black/30 border-white/10 text-gray-400 hover:text-white'
                          } disabled:opacity-50`}
                        >
                          {formatGateLabel(mode)}
                        </button>
                      ))}
                    </div>
                    {masterGateDraft.type === 'disabled' && (
                      <input
                        type="text"
                        disabled={!canEditScope}
                        maxLength={240}
                        placeholder="Unlock requirement message shown to users"
                        value={masterGateDraft.unlockRequirement ?? ''}
                        onChange={(e) => setMasterGateDraft((prev) => ({ ...prev, unlockRequirement: e.target.value }))}
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 outline-none focus:border-[#00d4ff]/60"
                      />
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-gray-400">
                    Synced to global default:{' '}
                    <span className={`font-semibold ${formatGateColor(overview.masterGate.effective.type)}`}>
                      {formatGateLabel(overview.masterGate.effective.type)}
                    </span>
                    {overview.masterGate.effective.unlockRequirement ? ` · ${overview.masterGate.effective.unlockRequirement}` : ''}
                  </p>
                )}
              </div>

              {/* Master 3P XP */}
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-gray-200 inline-flex items-center gap-1.5">
                    Master 3P XP (Sync Baseline)
                    <InfoHint
                      label="Master 3P XP Baseline"
                      text="Default XP awarded for partner surveys across all providers that stay synced to Master. Overriding a provider lets it set custom XP independently."
                    />
                  </span>
                  {!isGlobal && canEditScope && (
                    masterXpOverridden ? (
                      <button
                        type="button"
                        onClick={() => void handleResetMasterXp()}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-rose-300 hover:text-rose-200 whitespace-nowrap shrink-0"
                      >
                        <RotateCcw size={12} />
                        Reset to global
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setMasterXpOverridden(true);
                          setMasterSuccessXp(overview.masterXp.globalValue.successXp);
                          setMasterScreenoutXp(overview.masterXp.globalValue.screenoutXp);
                          setMasterResetTick((t) => t + 1);
                        }}
                        className="text-xs font-semibold text-[#00d4ff] hover:underline whitespace-nowrap shrink-0"
                      >
                        Override ({overview.masterXp.globalValue.successXp} / {overview.masterXp.globalValue.screenoutXp} XP)
                      </button>
                    )
                  )}
                </div>

                {isGlobal || masterXpOverridden ? (
                  <NumericScopeProvider scope={masterScope}>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="flex items-center gap-1 text-xs text-gray-400 mb-1">
                        Completion XP (Success)
                        <InfoHint
                          label="Completion XP"
                          text="Bonus XP credited on a verified full completion callback (subject to Social Guardrail XP caps)."
                        />
                      </label>
                      <NumericInput
                        min={0}
                        max={100000}
                        label="Master Completion XP"
                        resetToken={`${scope}-${masterResetTick}`}
                        disabled={!canEditScope}
                        value={masterSuccessXp}
                        onChangeValue={setMasterSuccessXp}
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs text-white tabular-nums font-mono outline-none focus:border-[#00d4ff]/60 disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="flex items-center gap-1 text-xs text-gray-400 mb-1">
                        Screen-Out XP (Failure)
                        <InfoHint
                          label="Screen-Out XP"
                          text="Consolation XP credited when a partner sends a disqualification/screen-out callback (if enabled)."
                        />
                      </label>
                      <NumericInput
                        min={0}
                        max={100000}
                        label="Master Screen-Out XP"
                        resetToken={`${scope}-${masterResetTick}`}
                        disabled={!canEditScope}
                        value={masterScreenoutXp}
                        onChangeValue={setMasterScreenoutXp}
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs text-white tabular-nums font-mono outline-none focus:border-[#00d4ff]/60 disabled:opacity-50"
                      />
                    </div>
                  </div>
                  </NumericScopeProvider>
                ) : (
                  <p className="text-xs text-gray-400 tabular-nums">
                    Synced to global master:{' '}
                    <span className="font-mono font-semibold text-white">
                      {overview.masterXp.effective.successXp} XP success · {overview.masterXp.effective.screenoutXp} XP screen-out
                    </span>
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Provider Grid */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Providers</h3>
              <span className="text-xs text-gray-400">Select a partner to override its visibility or XP</span>
            </div>

            {/* Mobile Provider Large-Tile Dropdown */}
            <MobileTileDropdown
              label="Selected Provider"
              ariaLabel="Select third-party survey provider"
              triggerClassName="bg-[#0b0b12] border-[#00d4ff]/50"
              chevronClassName="text-[#00d4ff]"
              triggerContent={
                selectedProvider ? (() => {
                  const isCustomXp =
                    selectedProvider.xp.source === 'global_provider' ||
                    selectedProvider.xp.source === 'platform_provider';
                  return (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-white truncate">{selectedProvider.name}</span>
                        <span className={`text-xs font-semibold shrink-0 ${formatGateColor(selectedProvider.gate.effective.type)}`}>
                          {formatGateLabel(selectedProvider.gate.effective.type)}
                        </span>
                      </div>
                      <p className="text-xs text-gray-400 line-clamp-1">{selectedProvider.tagline}</p>
                      <div className="flex items-center gap-1.5 text-xs text-gray-400 tabular-nums font-mono">
                        <span className="text-white">{selectedProvider.xp.effective.successXp}</span>
                        <span>/</span>
                        <span className="text-white">{selectedProvider.xp.effective.screenoutXp}</span>
                        <span>XP</span>
                        <span className="font-sans text-gray-600">·</span>
                        <span className={`font-sans truncate ${isCustomXp ? 'text-[#00d4ff]' : 'text-gray-400'}`}>
                          {isCustomXp ? 'Custom XP' : 'Master sync'}
                        </span>
                      </div>
                    </div>
                  );
                })() : (
                  <span className="text-xs text-gray-400">Select Provider...</span>
                )
              }
            >
              {(close) =>
                overview.providers.map((prov) => {
                  const isSelected = selectedProvider?.id === prov.id;
                  const isCustomXp = prov.xp.source === 'global_provider' || prov.xp.source === 'platform_provider';
                  return (
                    <button
                      key={prov.id}
                      type="button"
                      onClick={() => {
                        setSelectedProviderId(prov.id);
                        close();
                      }}
                      className={`w-full text-left p-4 rounded-xl border transition-colors ${
                        isSelected
                          ? 'bg-white/[0.06] border-[#00d4ff]/60'
                          : 'bg-[#0b0b12] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-white truncate">{prov.name}</span>
                        <span className={`text-xs font-semibold shrink-0 ${formatGateColor(prov.gate.effective.type)}`}>
                          {formatGateLabel(prov.gate.effective.type)}
                        </span>
                      </div>
                      <p className="text-xs text-gray-400 mt-1 line-clamp-2">{prov.tagline}</p>
                      <div className="flex items-center gap-1.5 text-xs text-gray-400 mt-3 pt-2.5 border-t border-white/10 tabular-nums font-mono">
                        <span className="text-white">{prov.xp.effective.successXp}</span>
                        <span>/</span>
                        <span className="text-white">{prov.xp.effective.screenoutXp}</span>
                        <span>XP</span>
                        <span className="font-sans text-gray-600">·</span>
                        <span className={`font-sans truncate ${isCustomXp ? 'text-[#00d4ff]' : 'text-gray-400'}`}>
                          {isCustomXp ? 'Custom XP' : 'Master sync'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-gray-500 mt-1 tabular-nums">
                        <span>{prov.integrated ? 'Live adapter' : 'Roadmap'} · {prov.stats.totalEvents} events</span>
                        <span className={`text-[0.6rem] uppercase font-bold ${isSelected ? 'text-[#00ff88]' : 'text-gray-400'}`}>
                          {isSelected ? 'Selected' : 'Select'}
                        </span>
                      </div>
                    </button>
                  );
                })
              }
            </MobileTileDropdown>

            {/* Desktop Provider Grid */}
            <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-3">
              {overview.providers.map((prov) => {
                const isSelected = selectedProvider?.id === prov.id;
                const isCustomXp = prov.xp.source === 'global_provider' || prov.xp.source === 'platform_provider';
                return (
                  <button
                    key={prov.id}
                    type="button"
                    onClick={() => setSelectedProviderId(prov.id)}
                    className={`text-left p-4 rounded-xl border transition-colors ${
                      isSelected
                        ? 'bg-white/[0.06] border-[#00d4ff]/60'
                        : 'bg-[#0b0b12] border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white truncate">{prov.name}</span>
                      <span className={`text-xs font-semibold shrink-0 ${formatGateColor(prov.gate.effective.type)}`}>
                        {formatGateLabel(prov.gate.effective.type)}
                      </span>
                    </div>
                    <p className="text-xs text-gray-400 mt-1 line-clamp-2 min-h-[2rem]">{prov.tagline}</p>
                    <div className="flex items-center gap-1.5 text-xs text-gray-400 mt-3 pt-2.5 border-t border-white/10 tabular-nums font-mono">
                      <span className="text-white">{prov.xp.effective.successXp}</span>
                      <span>/</span>
                      <span className="text-white">{prov.xp.effective.screenoutXp}</span>
                      <span>XP</span>
                      <span className="font-sans text-gray-600">·</span>
                      <span className={`font-sans truncate ${isCustomXp ? 'text-[#00d4ff]' : 'text-gray-400'}`}>
                        {isCustomXp ? 'Custom XP' : 'Master sync'}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 mt-1 tabular-nums">
                      {prov.integrated ? 'Live adapter' : 'Roadmap'} · {prov.stats.totalEvents} events
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Selected Provider Editor */}
          {selectedProvider && (
            <section className="rounded-xl bg-[#0b0b12] border border-white/10 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10">
                <div>
                  <h3 className="text-sm font-bold text-white">{selectedProvider.name} Settings</h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {selectedProvider.featureKey} · {selectedProvider.integrated ? 'S2S adapter live' : 'Integration pending'} ·{' '}
                    {formatXpSourceLabel(selectedProvider.xp.source)}
                  </p>
                </div>
                {canEditScope && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveProvider()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#00d4ff] text-black text-xs font-bold hover:brightness-110 disabled:opacity-50 transition-all whitespace-nowrap shrink-0"
                  >
                    <Save size={13} />
                    {saving ? 'Saving...' : `Save ${selectedProvider.name}`}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-white/10">
                {/* Left: Visibility & XP Override */}
                <div className="p-5 space-y-6">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-gray-200 inline-flex items-center gap-1.5">
                        Provider Visibility Gate
                        <InfoHint
                          label="Provider Visibility Gate"
                          text="Shows, locks (Disabled), or hides this individual offerwall partner inside the 3P Surveys section. Falls back to Global unless overridden for this platform."
                        />
                      </span>
                      {!isGlobal && canEditScope && (
                        provGateOverridden ? (
                          <button
                            type="button"
                            onClick={() => void handleResetProviderGate()}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-rose-300 hover:text-rose-200 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw size={12} />
                            Reset to global
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setProvGateOverridden(true);
                              setProvGateDraft({ ...selectedProvider.gate.globalValue });
                            }}
                            className="text-xs font-semibold text-[#00d4ff] hover:underline whitespace-nowrap shrink-0"
                          >
                            Override ({formatGateLabel(selectedProvider.gate.globalValue.type)})
                          </button>
                        )
                      )}
                    </div>

                    {isGlobal || provGateOverridden ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-3 gap-2">
                          {(['display', 'disabled', 'hidden'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              disabled={!canEditScope}
                              onClick={() => setProvGateDraft((prev) => ({ ...prev, type: mode }))}
                              className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                                provGateDraft.type === mode
                                  ? 'bg-white/12 border-[#00d4ff]/60 text-white'
                                  : 'bg-black/30 border-white/10 text-gray-400 hover:text-white'
                              } disabled:opacity-50`}
                            >
                              {formatGateLabel(mode)}
                            </button>
                          ))}
                        </div>
                        {provGateDraft.type === 'disabled' && (
                          <input
                            type="text"
                            disabled={!canEditScope}
                            maxLength={240}
                            placeholder="Unlock requirement message shown to users"
                            value={provGateDraft.unlockRequirement ?? ''}
                            onChange={(e) => setProvGateDraft((prev) => ({ ...prev, unlockRequirement: e.target.value }))}
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 outline-none focus:border-[#00d4ff]/60"
                          />
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-gray-400">
                        Synced to global default:{' '}
                        <span className={`font-semibold ${formatGateColor(selectedProvider.gate.effective.type)}`}>
                          {formatGateLabel(selectedProvider.gate.effective.type)}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="pt-5 border-t border-white/10 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-gray-200 inline-flex items-center gap-1.5">
                        XP Override ({selectedProvider.name})
                        <InfoHint
                          label="Provider XP Override"
                          text="Detaches this provider from the Master 3P XP baseline so it awards its own custom Completion & Screen-Out XP values."
                        />
                      </span>
                      {canEditScope && (
                        provXpOverridden ? (
                          <button
                            type="button"
                            onClick={() => void handleResetProviderXp()}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-rose-300 hover:text-rose-200 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw size={12} />
                            Reset to master
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setProvXpOverridden(true);
                              setProvSuccessXp(selectedProvider.xp.effective.successXp);
                              setProvScreenoutXp(selectedProvider.xp.effective.screenoutXp);
                              setProviderResetTick((t) => t + 1);
                            }}
                            className="text-xs font-semibold text-[#00d4ff] hover:underline whitespace-nowrap shrink-0"
                          >
                            Override master ({selectedProvider.xp.masterBaseline.successXp} / {selectedProvider.xp.masterBaseline.screenoutXp} XP)
                          </button>
                        )
                      )}
                    </div>

                    {provXpOverridden ? (
                      <NumericScopeProvider scope={providerScope}>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-gray-400 mb-1">Completion XP (Success)</label>
                          <NumericInput
                            min={0}
                            max={100000}
                            label={`${selectedProvider.name} Completion XP`}
                            resetToken={`${scope}-${selectedProviderId}-${providerResetTick}`}
                            disabled={!canEditScope}
                            value={provSuccessXp}
                            onChangeValue={setProvSuccessXp}
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs text-white tabular-nums font-mono outline-none focus:border-[#00d4ff]/60 disabled:opacity-50"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-gray-400 mb-1">Screen-Out XP (Failure)</label>
                          <NumericInput
                            min={0}
                            max={100000}
                            label={`${selectedProvider.name} Screen-Out XP`}
                            resetToken={`${scope}-${selectedProviderId}-${providerResetTick}`}
                            disabled={!canEditScope}
                            value={provScreenoutXp}
                            onChangeValue={setProvScreenoutXp}
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs text-white tabular-nums font-mono outline-none focus:border-[#00d4ff]/60 disabled:opacity-50"
                          />
                        </div>
                      </div>
                      </NumericScopeProvider>
                    ) : (
                      <p className="text-xs text-gray-400 tabular-nums">
                        Currently inheriting{' '}
                        <span className="font-mono font-semibold text-white">
                          {selectedProvider.xp.effective.successXp} XP success · {selectedProvider.xp.effective.screenoutXp} XP screen-out
                        </span>{' '}
                        ({formatXpSourceLabel(selectedProvider.xp.source).toLowerCase()}).
                      </p>
                    )}
                  </div>
                </div>

                {/* Right: Integration Readiness & Callback URL */}
                <div className="p-5 space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-4 border-b border-white/10 tabular-nums">
                    <div>
                      <span className="text-xs text-gray-500 flex items-center gap-1">
                        Credited
                        <InfoHint
                          label="Credited Callbacks"
                          text="Valid signed completion postbacks credited to user balances and logged to the platform ledger."
                        />
                      </span>
                      <span className="text-base font-bold font-mono text-emerald-400">{selectedProvider.stats.credited}</span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Screen-outs</span>
                      <span className="text-base font-bold font-mono text-cyan-300">{selectedProvider.stats.screenouts}</span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 flex items-center gap-1">
                        Reversals
                        <InfoHint
                          label="Chargebacks & Reversals"
                          text="Partner fraud reversals/chargebacks processed against prior survey payouts, deducting user P/XP and adjusting weekly leaderboard scores."
                        />
                      </span>
                      <span className="text-base font-bold font-mono text-amber-300">{selectedProvider.stats.reversals}</span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 flex items-center gap-1">
                        Rejected
                        <InfoHint
                          label="Rejected Signatures"
                          text="Incoming S2S postbacks dropped because their MD5/HMAC signature did not match your configured provider secret."
                        />
                      </span>
                      <span className="text-base font-bold font-mono text-rose-400">{selectedProvider.stats.rejected}</span>
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gray-400 font-mono inline-flex items-center gap-1">
                        {selectedProvider.secretEnvName ?? 'Postback secret'}
                        <InfoHint
                          label="Postback Secret"
                          text="Server environment secret configured in Secrets panel to verify incoming S2S postback signatures from this provider."
                        />
                      </span>
                      <span className={selectedProvider.secretConfigured ? 'font-semibold text-emerald-400' : 'font-semibold text-amber-300'}>
                        {selectedProvider.secretConfigured ? 'Configured' : 'Not set'}
                      </span>
                    </div>
                    {selectedProvider.id === 'cpx' && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-gray-400 font-mono inline-flex items-center gap-1">
                          CPX_USD_TO_LOCAL_RATE
                          <InfoHint
                            label="CPX USD Exchange Rate"
                            text="Server conversion factor translating CPX USD revenue into P for split calculation. When unset, server splits the partner local amount 50/50."
                          />
                        </span>
                        <span className={selectedProvider.usdRateConfigured ? 'font-semibold text-emerald-400 font-mono tabular-nums' : 'text-gray-400'}>
                          {selectedProvider.usdRateConfigured ? `${selectedProvider.usdToLocalRate} pts / $1` : 'Unset (50/50 fallback)'}
                        </span>
                      </div>
                    )}
                    <p className="text-xs text-gray-500 pt-1 leading-relaxed">{selectedProvider.callbackNotes}</p>
                  </div>

                  {selectedProvider.callbackUrlTemplate && (
                    <div className="pt-3 border-t border-white/10 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-gray-200 inline-flex items-center gap-1.5">
                          Postback URL Template
                          <InfoHint
                            label="S2S Callback URL"
                            text="Paste this exact URL into the provider's publisher dashboard so survey completions and reversals route to this backend."
                          />
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyUrl(selectedProvider.callbackUrlTemplate!)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#00d4ff] whitespace-nowrap shrink-0"
                        >
                          {copiedUrl ? <Check size={12} /> : <Copy size={12} />}
                          {copiedUrl ? 'Copied' : 'Copy URL'}
                        </button>
                      </div>
                      <pre className="p-3 rounded-lg bg-black/50 border border-white/10 text-[0.7rem] font-mono text-gray-300 overflow-x-auto whitespace-pre-wrap break-all">
                        {selectedProvider.callbackUrlTemplate}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* Recent Postbacks Event Log */}
          <section className="rounded-xl bg-[#0b0b12] border border-white/10 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">Recent Postbacks</h3>
                <InfoHint
                  label="S2S Postback Audit Log"
                  text="Inspect every raw callback hit received from survey partners. Click any row to view redacted query parameters and debug rejected signatures or reversals."
                />
                <span className="text-xs text-gray-500">·</span>
                <span className="text-xs text-gray-400 tabular-nums">{logTotal} matching events</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500" />
                  <input
                    type="text"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Search tx ID or user ID"
                    className="bg-black/40 border border-white/10 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-500 outline-none focus:border-[#00d4ff]/60 w-48"
                  />
                </div>
                <select
                  value={logProviderFilter}
                  onChange={(e) => setLogProviderFilter(e.target.value)}
                  className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/60"
                >
                  <option value="all">All providers</option>
                  {overview.providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void loadPostbacks()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-semibold text-gray-200 hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <RefreshCw size={12} className={logLoading ? 'animate-spin' : ''} />
                  Reload
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 px-5 py-2.5 border-b border-white/10 bg-black/20">
              {STATUS_FILTER_GROUPS.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => setLogStatusFilter(group.id)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    logStatusFilter === group.id
                      ? 'bg-[#00d4ff]/20 text-[#00d4ff]'
                      : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {group.label}
                </button>
              ))}
            </div>

            {logError && (
              <div className="p-4 text-xs text-rose-300 border-b border-white/10 flex items-center justify-between gap-2">
                <span>{logError}</span>
                <button type="button" onClick={() => void loadPostbacks()} className="underline text-rose-200">
                  Retry
                </button>
              </div>
            )}

            {logLoading && logItems.length === 0 ? (
              <div className="divide-y divide-white/5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-11 px-5 flex items-center">
                    <div className="h-3 w-full rounded bg-white/5 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : logItems.length === 0 ? (
              <div className="px-5 py-10 text-center space-y-2">
                <p className="text-sm font-semibold text-gray-300">No postback events yet</p>
                <p className="text-xs text-gray-500 max-w-md mx-auto">
                  Once CPX Research sends a completion, screen-out, or reversal callback to your API, it will appear here with redacted parameters and signature status.
                </p>
                {selectedProvider?.callbackUrlTemplate && (
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl(selectedProvider.callbackUrlTemplate!)}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-semibold text-[#00d4ff] hover:bg-white/10"
                  >
                    <Copy size={12} />
                    Copy CPX callback URL
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 text-[0.7rem] text-gray-500">
                      <th className="py-2.5 pl-5 pr-2 font-semibold w-8" />
                      <th className="py-2.5 px-2 font-semibold">Timestamp</th>
                      <th className="py-2.5 px-2 font-semibold">Provider</th>
                      <th className="py-2.5 px-2 font-semibold">Platform</th>
                      <th className="py-2.5 px-2 font-semibold">
                        <span className="inline-flex items-center gap-1">
                          External Tx ID
                          <InfoHint
                            label="External Transaction ID"
                            text="Unique survey transaction reference from the provider, used to guarantee idempotent payouts and match reversals."
                          />
                        </span>
                      </th>
                      <th className="py-2.5 px-2 font-semibold">User ID</th>
                      <th className="py-2.5 px-2 font-semibold">
                        <span className="inline-flex items-center gap-1">
                          Signature
                          <InfoHint
                            label="HMAC / Hash Signature"
                            text="Whether the callback hash matched the provider secret. Invalid callbacks never credit or debit balances."
                          />
                        </span>
                      </th>
                      <th className="py-2.5 pl-2 pr-5 font-semibold text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs">
                    {logItems.map((item) => {
                      const expanded = expandedRowId === item.id;
                      const st = formatPostbackStatus(item.processingStatus);
                      const queryEntries = Object.entries(item.parsedQuery);
                      return (
                        <tr key={item.id} className="group">
                          <td colSpan={8} className="p-0">
                            <button
                              type="button"
                              onClick={() => setExpandedRowId(expanded ? null : item.id)}
                              className="w-full grid grid-cols-[2rem_10.5rem_5.5rem_4.5rem_1fr_1fr_5.5rem_10rem] items-center text-left hover:bg-white/[0.03] transition-colors min-h-[40px]"
                            >
                              <span className="pl-5 pr-2 text-gray-500">
                                {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                              </span>
                              <span className="px-2 font-mono tabular-nums text-gray-400 truncate">
                                {new Date(item.createdAt).toLocaleString()}
                              </span>
                              <span className="px-2 font-semibold text-white uppercase">{item.provider}</span>
                              <span className="px-2 font-mono text-gray-400">{item.platformId}</span>
                              <span className="px-2 font-mono text-gray-200 truncate">{item.externalTxId}</span>
                              <span className="px-2 font-mono text-gray-400 truncate">{item.userId ?? '—'}</span>
                              <span className={`px-2 font-semibold ${item.signatureValid ? 'text-emerald-400' : 'text-rose-400'}`}>
                                {item.signatureValid ? 'Valid' : 'Invalid'}
                              </span>
                              <span className={`pl-2 pr-5 text-right font-semibold ${st.color}`}>{st.label}</span>
                            </button>
                            {expanded && (
                              <div className="px-10 py-3 bg-black/40 border-t border-white/5">
                                <p className="text-[0.7rem] text-gray-500 mb-2">
                                  Parsed callback parameters (sensitive signatures and tokens are redacted)
                                </p>
                                {queryEntries.length === 0 ? (
                                  <span className="text-xs text-gray-500">No query parameters recorded.</span>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1.5 text-xs">
                                    {queryEntries.map(([k, v]) => (
                                      <div key={k} className="flex items-baseline gap-2 min-w-0">
                                        <span className="font-mono text-gray-500 shrink-0">{k}:</span>
                                        <span className="font-mono text-gray-200 truncate">{v || '""'}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
