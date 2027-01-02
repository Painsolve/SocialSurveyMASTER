import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  BarChart3,
  Check,
  ChevronDown,
  ClipboardList,
  Copy,
  Gift,
  Globe,
  KeyRound,
  Landmark,
  Layers,
  MessageSquareText,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trophy,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import InfoHint from './InfoHint';
import { ApiError, dataService } from '../../services/dataService';
import { APP_VERSION } from '../../version';
import type {
  AdminPerk,
  AdminPlatformInfo,
  AdminSystemEnvStatus,
  DisplaySettings,
  DisplayType,
  FeatureSettings,
  FinancePoolKey,
  PayoutRecord,
  PlatformFinanceSummary,
  PoolThresholdState,
  SocialEconomyConfig,
  SparseSocialEconomyConfig,
  StaffProfile,
  UserRiskSummary,
} from '../../types';
import SocialConfigSection, { DEFAULT_SOCIAL_ECONOMY_CONFIG } from './SocialConfigSection';
import FloatingSaveBar from '../FloatingSaveBar';
import LevelStudio from './LevelStudio';
import PerkStudio from './PerkStudio';
import InternalSurveyStudio from './InternalSurveyStudio';
import ThirdPartySurveyStudio from './ThirdPartySurveyStudio';
import PlatformFinanceStudio from './PlatformFinanceStudio';
import NumericInput, { NumericScopeProvider, useNumericValidationScope } from './NumericInput';
import AdminAnalyticsStudio from './AdminAnalyticsStudio';
import PlatformSecurityPanel from './PlatformSecurityPanel';
import ModerationPanel from './ModerationPanel';
import AlphaFeedbackPanel from './AlphaFeedbackPanel';
import ArenaStudio from './ArenaStudio';
import FraudInvestigationsPanel from './FraudInvestigationsPanel';
import AdminUserPublicProfilePanel from './AdminUserPublicProfilePanel';

function formatRiskLabel(status?: string): string {
  switch (status) {
    case 'watchlist':
      return 'Watchlist';
    case 'high_risk':
      return 'High Risk';
    case 'blocked':
      return 'Blocked';
    default:
      return 'Clear';
  }
}

function riskBadgeClass(status?: string): string {
  switch (status) {
    case 'watchlist':
      return 'bg-amber-500/15 border-amber-500/40 text-amber-300';
    case 'high_risk':
      return 'bg-orange-500/15 border-orange-500/40 text-orange-300';
    case 'blocked':
      return 'bg-red-500/15 border-red-500/40 text-red-400';
    default:
      return 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]';
  }
}

interface AdminConsoleProps {
  onExit?: () => void;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
  onUserBlocked?: (userId: string) => void;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type AdminTabId =
  | 'configs'
  | 'social'
  | 'finance'
  | 'analytics'
  | 'arena'
  | 'surveys'
  | 'perks'
  | 'levels'
  | 'users'
  | 'fraud'
  | 'payouts'
  | 'moderation'
  | 'alpha_feedback'
  | 'gateway'
  | 'audit';

const ADMIN_TABS: Array<{ id: AdminTabId; label: string; description: string; icon: typeof Sliders }> = [
  { id: 'configs', label: 'Features & Global Rates', description: 'Global defaults and per-platform overrides', icon: Sliders },
  { id: 'social', label: 'Social & Guardrails', description: 'Reset cadences, stacking ceilings, pool floors, community caps & leaderboards', icon: ShieldCheck },
  { id: 'finance', label: 'Finance & Treasury', description: 'Master balance, liabilities, 3P splits & low-balance alerts', icon: Landmark },
  { id: 'analytics', label: 'Analytics & Telemetry', description: 'Global & platform survey funnel, earnings & retention metrics', icon: BarChart3 },
  { id: 'arena', label: 'Arena Studio', description: 'Skill competition games, modes, entry tiers, legal CMS & live rooms', icon: Trophy },
  { id: 'surveys', label: 'Surveys', description: 'Internal smart surveys and 3P partner routers (CPX, BitLabs, InBrain, Pollfish)', icon: ClipboardList },
  { id: 'perks', label: 'Perks & Missions', description: 'Gifts, polls, missions, and loyalty streaks', icon: Gift },
  { id: 'levels', label: 'Level Studio', description: 'XP curve, milestone pass levels, unlocks & rewards', icon: Award },
  { id: 'users', label: 'Users & Per-User Overrides', description: 'Accounts, risk telemetry, and ledger adjustments', icon: Users },
  { id: 'fraud', label: 'Fraud & Investigations', description: 'Cluster review queue, profile overlap & bulk decisions', icon: ShieldAlert },
  { id: 'payouts', label: 'Payout Queue', description: 'Approve, pay, or reject cashout requests', icon: Wallet },
  { id: 'moderation', label: 'Moderation', description: 'Maintenance mode, access gates, kill switch & word filter', icon: ShieldAlert },
  { id: 'alpha_feedback', label: 'Alpha Feedback', description: 'Temporary 1-time alpha tester responses & bulk export', icon: MessageSquareText },
  { id: 'gateway', label: 'Gateway & API Keys', description: 'HMAC gateway policy and platform API credentials', icon: KeyRound },
  { id: 'audit', label: 'Audit Logs', description: 'Immutable staff action history', icon: Layers },
];

function cloneValue<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function stableStringify(val: unknown): string {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export default function AdminConsole({ onExit, onNotify, onUserBlocked }: AdminConsoleProps) {
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [bootstrapStatus, setBootstrapStatus] = useState<{ needsBootstrap: boolean; requiresPasscode: boolean } | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  // Auth form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [bootstrapPasscode, setBootstrapPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  // Workspace navigation
  const [tab, setTab] = useState<AdminTabId>('configs');
  const [fraudFocusUserId, setFraudFocusUserId] = useState<string | null>(null);
  const [surveysSubTab, setSurveysSubTab] = useState<'internal' | 'third_party'>('internal');
  const [isTabMenuOpen, setIsTabMenuOpen] = useState(false);
  const tabMenuRef = useRef<HTMLDivElement | null>(null);
  const [platforms, setPlatforms] = useState<AdminPlatformInfo[]>([]);
  const [selectedPlatform, setSelectedPlatform] = useState<string>('ss');
  const [configScope, setConfigScope] = useState<'global' | string>('global');

  // Global config editor state & saved baseline
  const defaultRates = {
    defaultBoostPct: 0,
    boostSchedule: { enabled: true, dayOfWeek: 1, pct: 10, label: 'MONDAY 10% BOOST', minLevel: 1 },
    referralPct: 15,
    payoutMinimums: { paypal: 500, bank: 1000, crypto: 2000 },
    thirdPartyXp: { successXp: 25, screenoutXp: 5 },
  };
  const [globalFeatures, setGlobalFeatures] = useState<DisplaySettings>({});
  const [savedGlobalFeatures, setSavedGlobalFeatures] = useState<DisplaySettings>({});
  const [globalRates, setGlobalRates] = useState<any>(defaultRates);
  const [savedGlobalRates, setSavedGlobalRates] = useState<any>(defaultRates);
  const [globalSocial, setGlobalSocial] = useState<SocialEconomyConfig>(DEFAULT_SOCIAL_ECONOMY_CONFIG);
  const [savedGlobalSocial, setSavedGlobalSocial] = useState<SocialEconomyConfig>(DEFAULT_SOCIAL_ECONOMY_CONFIG);

  // Platform sparse override state & saved baseline
  const [platformOverrides, setPlatformOverrides] = useState<{
    features: DisplaySettings;
    rates: Record<string, any>;
    social: SparseSocialEconomyConfig;
  }>({ features: {}, rates: {}, social: {} });
  const [savedPlatformOverrides, setSavedPlatformOverrides] = useState<{
    features: DisplaySettings;
    rates: Record<string, any>;
    social: SparseSocialEconomyConfig;
  }>({ features: {}, rates: {}, social: {} });
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const ratesScope = useNumericValidationScope();
  const [ratesResetTick, setRatesResetTick] = useState(0);

  // New platform form
  const [showNewPlatform, setShowNewPlatform] = useState(false);
  const [newPlatId, setNewPlatId] = useState('');
  const [newPlatName, setNewPlatName] = useState('');
  const [newPlatHost, setNewPlatHost] = useState('');

  // Perks state
  const [perks, setPerks] = useState<AdminPerk[]>([]);

  // Users & Overrides state
  const [userSearch, setUserSearch] = useState('');
  const [users, setUsers] = useState<any[]>([]);
  const [selectedUserDetail, setSelectedUserDetail] = useState<any | null>(null);
  type UserOverridesDraft = {
    boostActive: boolean;
    boostValue: string;
    reason: string;
    displaySettings: DisplaySettings;
  };
  const emptyUserOverridesDraft: UserOverridesDraft = {
    boostActive: false,
    boostValue: '',
    reason: '',
    displaySettings: {},
  };
  const [savedUserOverrides, setSavedUserOverrides] = useState<UserOverridesDraft>(emptyUserOverridesDraft);
  const [draftUserOverrides, setDraftUserOverrides] = useState<UserOverridesDraft>(emptyUserOverridesDraft);
  const [savingUserOverrides, setSavingUserOverrides] = useState(false);
  const [adjustAmount, setAdjustAmount] = useState<string>('');
  const [adjustPool, setAdjustPool] = useState<FinancePoolKey>('reserve');
  const [adjustReason, setAdjustReason] = useState<string>('');
  const [riskActionReason, setRiskActionReason] = useState<string>('');
  const [riskActionLoading, setRiskActionLoading] = useState(false);
  const [confirmBlockUserId, setConfirmBlockUserId] = useState<string | null>(null);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [generatedPasswordResult, setGeneratedPasswordResult] = useState<{
    userId: string;
    password: string;
  } | null>(null);
  const [copiedGeneratedPassword, setCopiedGeneratedPassword] = useState(false);

  // Payouts, Finance & Audit state
  const [payouts, setPayouts] = useState<PayoutRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [financeSummary, setFinanceSummary] = useState<PlatformFinanceSummary | null>(null);
  const [envStatus, setEnvStatus] = useState<AdminSystemEnvStatus | null>(null);

  useEffect(() => {
    const init = async () => {
      try {
        if (dataService.getStaffToken()) {
          try {
            const me = await dataService.getStaffMe();
            setStaff(me.staff);
            return;
          } catch (meErr) {
            dataService.setStaffToken(null);
            if (!(meErr instanceof ApiError && meErr.status === 401)) {
              throw meErr;
            }
          }
        }
        const status = await dataService.getBootstrapStatus();
        setBootstrapStatus(status);
      } catch (bootstrapErr) {
        setBootstrapStatus({ needsBootstrap: false, requiresPasscode: false });
        const message = bootstrapErr instanceof Error ? bootstrapErr.message : 'Unable to reach Admin API.';
        setAuthError(`Cannot reach Admin API (${message}).`);
      } finally {
        setAuthLoading(false);
      }
    };
    init();
  }, []);

  const refreshEnvStatus = async () => {
    if (!staff) return;
    try {
      const next = await dataService.getAdminSystemEnvStatus();
      setEnvStatus(next);
    } catch {
      // Non-critical diagnostic fetch
    }
  };

  const loadWorkspace = async () => {
    if (!staff) return;
    try {
      const [plats, sysEnv] = await Promise.all([
        dataService.getAdminPlatforms(),
        dataService.getAdminSystemEnvStatus().catch(() => null),
      ]);
      setPlatforms(plats);
      if (sysEnv) setEnvStatus(sysEnv);
      const activePlat = plats[0]?.id ?? 'ss';
      setSelectedPlatform(activePlat);
      if (staff.role !== 'super_admin' && configScope === 'global') {
        setConfigScope(activePlat);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load platforms.', 'error');
    }
  };

  useEffect(() => {
    if (staff) {
      loadWorkspace();
    }
  }, [staff]);

  useEffect(() => {
    if (!isTabMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (tabMenuRef.current && !tabMenuRef.current.contains(e.target as Node)) {
        setIsTabMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTabMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isTabMenuOpen]);

  const loadConfigForScope = async (scope: string) => {
    if (!staff) return;
    try {
      if (scope === 'global') {
        const g = await dataService.getGlobalConfig();
        setGlobalFeatures(cloneValue(g.features));
        setSavedGlobalFeatures(cloneValue(g.features));
        setGlobalRates(cloneValue(g.rates));
        setSavedGlobalRates(cloneValue(g.rates));
        const nextSocial = cloneValue(g.social ?? DEFAULT_SOCIAL_ECONOMY_CONFIG);
        setGlobalSocial(nextSocial);
        setSavedGlobalSocial(cloneValue(nextSocial));
        setLoadedScope('global');
      } else {
        const res = await dataService.getPlatformConfig(scope);
        setGlobalFeatures(cloneValue(res.global.features));
        setSavedGlobalFeatures(cloneValue(res.global.features));
        setGlobalRates(cloneValue(res.global.rates));
        setSavedGlobalRates(cloneValue(res.global.rates));
        const nextGlobalSocial = cloneValue(res.global.social ?? DEFAULT_SOCIAL_ECONOMY_CONFIG);
        setGlobalSocial(nextGlobalSocial);
        setSavedGlobalSocial(cloneValue(nextGlobalSocial));
        const nextOverrides = {
          features: res.platformOverrides?.features ?? {},
          rates: res.platformOverrides?.rates ?? {},
          social: res.platformOverrides?.social ?? {},
        };
        setPlatformOverrides(cloneValue(nextOverrides));
        setSavedPlatformOverrides(cloneValue(nextOverrides));
        setLoadedScope(scope);
      }
      setRatesResetTick((t) => t + 1);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load config.', 'error');
    }
  };

  useEffect(() => {
    if (staff && selectedPlatform) {
      dataService
        .getAdminFinance(selectedPlatform, { limit: 10 })
        .then(setFinanceSummary)
        .catch(() => {});
    }
  }, [staff, selectedPlatform]);

  useEffect(() => {
    if (staff && (tab === 'configs' || tab === 'social')) {
      loadConfigForScope(configScope);
    }
    if (staff && tab === 'perks') {
      dataService.getAdminPerks(selectedPlatform).then(setPerks).catch(() => {});
      loadConfigForScope(selectedPlatform);
    }
    if (staff && tab === 'users') {
      setSelectedUserDetail(null);
      setGeneratedPasswordResult(null);
      setCopiedGeneratedPassword(false);
      setSavedUserOverrides({ boostActive: false, boostValue: '', reason: '', displaySettings: {} });
      setDraftUserOverrides({ boostActive: false, boostValue: '', reason: '', displaySettings: {} });
      dataService.getAdminUsers(selectedPlatform, userSearch).then(setUsers).catch(() => {});
    }
    if (staff && tab === 'payouts') {
      dataService.getAdminPayouts(selectedPlatform).then(setPayouts).catch(() => {});
    }
    if (staff && tab === 'audit') {
      dataService.getAuditLogs().then(setAuditLogs).catch(() => {});
    }
  }, [staff, tab, configScope, selectedPlatform]);

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await dataService.bootstrapAdmin({ email, password, displayName, bootstrapPasscode });
      setStaff(res.staff);
      setBootstrapStatus({ needsBootstrap: false, requiresPasscode: false });
      onNotify('Admin account claimed and signed in!', 'success');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Setup failed.');
    }
  };

  const handleStaffLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await dataService.staffLogin({ email, password });
      setStaff(res.staff);
      onNotify(`Signed in as ${res.staff.displayName}`, 'success');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed.');
    }
  };

  const handleSaveConfig = async () => {
    if (tab === 'configs' && !ratesScope.validateOrNotify(onNotify)) return;
    setSavingConfig(true);
    try {
      if (configScope === 'global') {
        const saved = await dataService.updateGlobalConfig({
          features: globalFeatures,
          rates: globalRates,
          social: globalSocial,
        });
        const nextF = cloneValue(saved?.features ?? globalFeatures);
        const nextR = cloneValue(saved?.rates ?? globalRates);
        const nextS = cloneValue(saved?.social ?? globalSocial);
        setGlobalFeatures(nextF);
        setSavedGlobalFeatures(cloneValue(nextF));
        setGlobalRates(nextR);
        setSavedGlobalRates(cloneValue(nextR));
        setGlobalSocial(nextS);
        setSavedGlobalSocial(cloneValue(nextS));
        onNotify('Saved Global Default configuration!', 'success');
      } else {
        const featuresPayload: Record<string, unknown> = { ...platformOverrides.features };
        for (const k of Object.keys(savedPlatformOverrides.features)) {
          if (!(k in platformOverrides.features)) {
            featuresPayload[k] = null;
          }
        }
        const ratesPayload: Record<string, unknown> = { ...platformOverrides.rates };
        for (const k of Object.keys(savedPlatformOverrides.rates)) {
          if (!(k in platformOverrides.rates)) {
            ratesPayload[k] = null;
          }
        }
        const socialPayload: Record<string, unknown> = { ...platformOverrides.social };
        for (const k of Object.keys(savedPlatformOverrides.social)) {
          if (!(k in platformOverrides.social)) {
            socialPayload[k] = null;
          }
        }

        const res = await dataService.updatePlatformConfig(configScope, {
          features: featuresPayload,
          rates: ratesPayload,
          social: socialPayload,
        });
        const nextOverrides = {
          features: res.platformOverrides?.features ?? {},
          rates: res.platformOverrides?.rates ?? {},
          social: res.platformOverrides?.social ?? {},
        };
        setPlatformOverrides(cloneValue(nextOverrides));
        setSavedPlatformOverrides(cloneValue(nextOverrides));
        onNotify(`Saved ${configScope.toUpperCase()} overrides!`, 'success');
      }
      setRatesResetTick((t) => t + 1);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCancelConfigChanges = () => {
    if (configScope === 'global') {
      setGlobalFeatures(cloneValue(savedGlobalFeatures));
      setGlobalRates(cloneValue(savedGlobalRates));
      setGlobalSocial(cloneValue(savedGlobalSocial));
    } else {
      setPlatformOverrides(cloneValue(savedPlatformOverrides));
    }
    setRatesResetTick((t) => t + 1);
  };

  const handlePlatformFeatureSelect = (key: string, nextValue: string) => {
    if (nextValue === 'global_sync') {
      setPlatformOverrides((prev) => {
        const nextFeatures = { ...prev.features };
        delete nextFeatures[key];
        return { ...prev, features: nextFeatures };
      });
      return;
    }

    const gDefault = globalFeatures[key];
    setPlatformOverrides((prev) => ({
      ...prev,
      features: {
        ...prev.features,
        [key]: {
          type: nextValue as DisplayType,
          ...(nextValue === 'disabled'
            ? { unlockRequirement: prev.features[key]?.unlockRequirement ?? gDefault?.unlockRequirement ?? '' }
            : {}),
        },
      },
    }));
  };

  const handleResetPlatformRateKey = (rateKey: string) => {
    setPlatformOverrides((prev) => {
      const nextRates = { ...prev.rates };
      delete nextRates[rateKey];
      return { ...prev, rates: nextRates };
    });
    setRatesResetTick((t) => t + 1);
  };

  const handleCreatePlatform = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await dataService.createPlatform({
        id: newPlatId,
        name: newPlatName,
        apiHost: newPlatHost,
        webOrigins: [],
      });
      setShowNewPlatform(false);
      setNewPlatId('');
      setNewPlatName('');
      setNewPlatHost('');
      await loadWorkspace();
      onNotify('New platform registered!', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not register platform.', 'error');
    }
  };

  const inspectUser = async (userId: string) => {
    try {
      const detail = await dataService.getAdminUserDetail(selectedPlatform, userId);
      setSelectedUserDetail(detail);
      setConfirmBlockUserId(null);
      setRiskActionReason('');
      setGeneratedPasswordResult(null);
      setCopiedGeneratedPassword(false);
      const raw = detail.config?.rawOverrides ?? {};
      const hasBoostOverride =
        raw.boostPct !== undefined && raw.boostPct !== null && detail.config.annotated.boostPct.source === 'user_override';
      const baseline: UserOverridesDraft = {
        boostActive: hasBoostOverride,
        boostValue: hasBoostOverride ? String(raw.boostPct) : '',
        reason: '',
        displaySettings: cloneValue(raw.displaySettings ?? {}),
      };
      setSavedUserOverrides(baseline);
      setDraftUserOverrides(cloneValue(baseline));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to inspect user.', 'error');
    }
  };

  const handleUserFeatureChange = (featureKey: string, val: string, unlockRequirement?: string) => {
    if (val === 'platform_sync') {
      setDraftUserOverrides((prev) => {
        const nextDisplay = { ...prev.displaySettings };
        delete nextDisplay[featureKey];
        return { ...prev, displaySettings: nextDisplay };
      });
      return;
    }

    setDraftUserOverrides((prev) => ({
      ...prev,
      displaySettings: {
        ...prev.displaySettings,
        [featureKey]: {
          type: val as DisplayType,
          ...(val === 'disabled'
            ? {
                unlockRequirement:
                  prev.displaySettings[featureKey]?.unlockRequirement ?? unlockRequirement ?? '',
              }
            : {}),
        },
      },
    }));
  };

  const handleCancelUserOverrides = () => {
    setDraftUserOverrides(cloneValue(savedUserOverrides));
  };

  const handleSaveUserOverrides = async () => {
    if (!selectedUserDetail) return;
    const userId = selectedUserDetail.user.id;
    if (draftUserOverrides.boostActive) {
      const pct = Number(draftUserOverrides.boostValue);
      if (draftUserOverrides.boostValue.trim() === '' || Number.isNaN(pct)) {
        onNotify('Enter a numeric boost percentage.', 'error');
        return;
      }
    }

    setSavingUserOverrides(true);
    try {
      const hasAnyDraftOverride =
        draftUserOverrides.boostActive || Object.keys(draftUserOverrides.displaySettings).length > 0;

      if (!hasAnyDraftOverride) {
        await dataService.resetUserOverrideKey(selectedPlatform, userId, '*');
      } else {
        for (const key of Object.keys(savedUserOverrides.displaySettings)) {
          if (!(key in draftUserOverrides.displaySettings)) {
            await dataService.resetUserOverrideKey(selectedPlatform, userId, `displaySettings.${key}`);
          }
        }
        if (savedUserOverrides.boostActive && !draftUserOverrides.boostActive) {
          await dataService.resetUserOverrideKey(selectedPlatform, userId, 'boostPct');
        }

        const boostSetOrChanged =
          draftUserOverrides.boostActive &&
          (!savedUserOverrides.boostActive ||
            Number(draftUserOverrides.boostValue) !== Number(savedUserOverrides.boostValue) ||
            draftUserOverrides.reason.trim() !== savedUserOverrides.reason.trim());

        const featuresToUpsert: DisplaySettings = {};
        for (const [k, v] of Object.entries(draftUserOverrides.displaySettings) as [string, FeatureSettings][]) {
          if (stableStringify(v) !== stableStringify(savedUserOverrides.displaySettings[k])) {
            featuresToUpsert[k] = v;
          }
        }

        if (boostSetOrChanged || Object.keys(featuresToUpsert).length > 0) {
          await dataService.updateUserOverrides(selectedPlatform, userId, {
            ...(draftUserOverrides.boostActive ? { boostPct: Number(draftUserOverrides.boostValue) } : {}),
            ...(Object.keys(featuresToUpsert).length > 0 ? { displaySettings: featuresToUpsert } : {}),
            reason:
              draftUserOverrides.reason.trim() ||
              (boostSetOrChanged ? 'Manual admin boost override' : 'Feature access override'),
          });
        }
      }

      await inspectUser(userId);
      dataService.getAdminUsers(selectedPlatform, userSearch).then(setUsers).catch(() => {});
      onNotify(`Saved overrides for ${selectedUserDetail.user.username}!`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save user overrides.', 'error');
    } finally {
      setSavingUserOverrides(false);
    }
  };

  const applyLedgerAdjustment = async () => {
    if (!selectedUserDetail) return;
    const amt = Number(adjustAmount);
    if (!amt || !adjustReason.trim()) {
      onNotify('Enter an amount and reason.', 'error');
      return;
    }
    try {
      await dataService.adjustUserLedger(selectedPlatform, selectedUserDetail.user.id, {
        amount: amt,
        pool: adjustPool,
        reason: adjustReason.trim(),
      });
      setAdjustAmount('');
      setAdjustReason('');
      await inspectUser(selectedUserDetail.user.id);
      dataService.getAdminUsers(selectedPlatform, userSearch).then(setUsers).catch(() => {});
      dataService.getAdminFinance(selectedPlatform, { limit: 10 }).then(setFinanceSummary).catch(() => {});
      onNotify('Ledger adjusted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Ledger adjustment failed.', 'error');
    }
  };

  const handlePayoutDecision = async (payoutId: string, status: 'approved' | 'paid' | 'rejected') => {
    try {
      await dataService.reviewAdminPayout(selectedPlatform, payoutId, { status });
      const rows = await dataService.getAdminPayouts(selectedPlatform);
      setPayouts(rows);
      dataService.getAdminFinance(selectedPlatform, { limit: 10 }).then(setFinanceSummary).catch(() => {});
      onNotify(`Payout marked as ${status}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Payout action failed.', 'error');
    }
  };

  const handleRiskAction = async (
    action: 'clear' | 'watchlist' | 'hold_payouts' | 'release_payouts' | 'block' | 'unblock'
  ) => {
    if (!selectedUserDetail) return;
    setRiskActionLoading(true);
    try {
      const summary = await dataService.applyUserRiskAction(
        selectedPlatform,
        selectedUserDetail.user.id,
        action,
        riskActionReason.trim() || undefined
      );
      setConfirmBlockUserId(null);
      setRiskActionReason('');
      setSelectedUserDetail((prev: any) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                status: action === 'block' ? 'suspended' : action === 'unblock' ? 'active' : prev.user.status,
              },
              riskSummary: summary,
            }
          : prev
      );
      if (action === 'block') {
        onUserBlocked?.(selectedUserDetail.user.id);
      }
      dataService.getAdminUsers(selectedPlatform, userSearch).then(setUsers).catch(() => {});
      onNotify(`Applied risk action: ${action.replace(/_/g, ' ')}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Risk action failed.', 'error');
    } finally {
      setRiskActionLoading(false);
    }
  };

  const handleResetUserPassword = async () => {
    if (!selectedUserDetail) return;
    const userId = selectedUserDetail.user.id;
    setResettingPassword(true);
    setCopiedGeneratedPassword(false);
    try {
      const res = await dataService.resetAdminUserPassword(selectedPlatform, userId);
      setGeneratedPasswordResult({ userId: res.userId, password: res.temporaryPassword });
      onNotify(`Password reset for ${res.username}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset user password.', 'error');
    } finally {
      setResettingPassword(false);
    }
  };

  const handleCopyGeneratedPassword = async () => {
    if (!generatedPasswordResult) return;
    try {
      await navigator.clipboard.writeText(generatedPasswordResult.password);
      setCopiedGeneratedPassword(true);
      setTimeout(() => setCopiedGeneratedPassword(false), 2000);
    } catch {
      onNotify('Could not access clipboard. Please copy the password manually.', 'error');
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#020202] flex items-center justify-center text-[#00d4ff] font-extrabold uppercase tracking-widest">
        Loading Admin API...
      </div>
    );
  }

  if (!staff) {
    const isBootstrap = bootstrapStatus?.needsBootstrap;
    return (
      <div className="min-h-screen bg-[#020202] text-white flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md glass-card-purple rounded-3xl p-6 border border-[#00d4ff]/30">
          <div className="flex justify-between items-center mb-6">
            <div>
              <h1 className="text-xl font-extrabold uppercase tracking-wider">
                {isBootstrap ? 'Claim Initial Super Admin' : 'Staff Sign In'}
              </h1>
            </div>
            {onExit && (
              <button onClick={onExit} className="glass-card px-3 py-1.5 rounded-xl text-xs font-bold text-gray-300">
                Back
              </button>
            )}
          </div>

          <form onSubmit={isBootstrap ? handleBootstrap : handleStaffLogin} className="space-y-3">
            {isBootstrap && (
              <>
                <p className="text-xs text-gray-400 mb-2">
                  No staff accounts exist yet. Create the root <code className="text-[#00d4ff]">super_admin</code> account to lock bootstrap setup.
                </p>
                <div>
                  <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Display Name</label>
                  <input
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Owner / Maintainer"
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none"
                  />
                </div>
                {bootstrapStatus?.requiresPasscode && (
                  <div>
                    <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Bootstrap Passcode</label>
                    <input
                      type="password"
                      required
                      value={bootstrapPasscode}
                      onChange={(e) => setBootstrapPasscode(e.target.value)}
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none"
                    />
                  </div>
                )}
              </>
            )}

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Staff Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none"
              />
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min. 8 characters"
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none"
              />
            </div>

            {authError && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300">
                {authError}
              </div>
            )}

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-[#00d4ff] text-black font-extrabold text-xs uppercase tracking-widest hover:opacity-90 transition-opacity mt-2"
            >
              {isBootstrap ? 'Create Super Admin & Enter' : 'Sign In to Admin API'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const isGlobalScope = configScope === 'global';
  const hasBaseBoostOverride = platformOverrides.rates.defaultBoostPct !== undefined;
  const hasReferralOverride = platformOverrides.rates.referralPct !== undefined;
  const hasScheduleOverride = platformOverrides.rates.boostSchedule !== undefined;
  const hasMinsOverride = platformOverrides.rates.payoutMinimums !== undefined;

  const isGlobalDirty =
    loadedScope === 'global' &&
    (stableStringify(globalFeatures) !== stableStringify(savedGlobalFeatures) ||
      stableStringify(globalRates) !== stableStringify(savedGlobalRates) ||
      stableStringify(globalSocial) !== stableStringify(savedGlobalSocial));
  const isPlatformDirty =
    loadedScope !== null &&
    loadedScope !== 'global' &&
    loadedScope === configScope &&
    stableStringify(platformOverrides) !== stableStringify(savedPlatformOverrides);
  const hasUnsavedConfigChanges =
    (tab === 'configs' || tab === 'social') &&
    ((isGlobalScope ? isGlobalDirty : isPlatformDirty) || (tab === 'configs' && ratesScope.hasDirtyInvalid));
  const hasUnsavedUserChanges =
    tab === 'users' &&
    Boolean(selectedUserDetail) &&
    stableStringify(draftUserOverrides) !== stableStringify(savedUserOverrides);
  const activeTabInfo = ADMIN_TABS.find((item) => item.id === tab) ?? ADMIN_TABS[0];
  const ActiveTabIcon = activeTabInfo.icon;

  return (
    <div className="min-h-screen bg-[#020202] text-white pb-28 print:pb-0">
      <div className="w-[94%] max-w-[1200px] mx-auto pt-5 space-y-6">
        {/* Top Bar */}
        <div className="glass-card-purple rounded-2xl p-4 flex flex-wrap justify-between items-center gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {onExit && (
              <button
                type="button"
                onClick={onExit}
                aria-label="Exit Admin Console"
                className="glass-card min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-gray-300 hover:text-white shrink-0"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[0.6rem] font-extrabold text-[#00d4ff] uppercase tracking-widest">
                  admin.api.domain · {staff.role.replace('_', ' ')}
                </span>
                {envStatus && (
                  <span className="inline-flex items-center gap-1">
                    <span
                      title={envStatus.mirrorStatus.note}
                      className={`px-1.5 py-0.5 rounded border font-mono text-[0.55rem] font-extrabold uppercase ${
                        envStatus.appEnv === 'live'
                          ? 'bg-[#00ff88]/15 border-[#00ff88]/40 text-[#00ff88]'
                          : envStatus.appEnv === 'test'
                            ? 'bg-[#00d4ff]/15 border-[#00d4ff]/40 text-[#00d4ff]'
                            : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                      }`}
                    >
                      ENV: {envStatus.appEnv.toUpperCase()}
                      {envStatus.mirrorStatus.state === 'synced_from_test' ? ' · Test Mirror' : ''}
                    </span>
                    <InfoHint
                      label="Runtime environment badge info"
                      text="Shows active server environment (DEV, TEST, or LIVE) and whether LIVE schema/config was mirrored from TEST. Full deployment controls live in Gateway & API Keys."
                    />
                  </span>
                )}
                <span className="px-1.5 py-0.5 rounded border border-white/15 bg-white/5 font-mono text-[0.55rem] font-extrabold text-gray-300 tracking-wide">
                  {APP_VERSION}
                </span>
              </div>
              <h1 className="text-base sm:text-lg font-extrabold uppercase tracking-wider truncate">
                Core &amp; Platform Admin Console
              </h1>
            </div>
          </div>

          <div className="w-full md:w-auto flex flex-col gap-2.5 md:items-end">
            <div className="flex items-center gap-1.5 w-full md:w-auto">
              <select
                value={selectedPlatform}
                onChange={(e) => {
                  setSelectedPlatform(e.target.value);
                  if (configScope !== 'global') setConfigScope(e.target.value);
                }}
                className="w-full md:w-auto min-w-0 bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-bold uppercase text-white outline-none"
              >
                {platforms.map((p) => (
                  <option key={p.id} value={p.id}>
                    Platform: {p.id.toUpperCase()} ({p.name})
                  </option>
                ))}
              </select>
              <InfoHint
                label="Platform selector info"
                text="Scopes all admin tabs (Finance, Surveys, Arena, Users, Payouts, Moderation, and Platform Overrides) to the selected platform tenant."
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {staff.role === 'super_admin' && (
                <button
                  type="button"
                  onClick={() => setShowNewPlatform(!showNewPlatform)}
                  className="glass-card px-3 py-2 rounded-xl text-xs font-bold uppercase text-[#00ff88] flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus size={14} /> Platform
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  dataService.setStaffToken(null);
                  setStaff(null);
                }}
                className="glass-card px-3 py-2 rounded-xl text-xs font-bold uppercase text-gray-400 hover:text-white whitespace-nowrap shrink-0"
              >
                Lock
              </button>
            </div>
          </div>
        </div>

        {/* Register Future Platform Drawer */}
        {showNewPlatform && (
          <form onSubmit={handleCreatePlatform} className="glass-card p-4 rounded-2xl grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="text-[0.6rem] uppercase text-gray-400 block mb-1">Platform Slug</label>
              <input
                required
                value={newPlatId}
                onChange={(e) => setNewPlatId(e.target.value)}
                placeholder="e.g. rewards2"
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
              />
            </div>
            <div>
              <label className="text-[0.6rem] uppercase text-gray-400 block mb-1">Platform Name</label>
              <input
                required
                value={newPlatName}
                onChange={(e) => setNewPlatName(e.target.value)}
                placeholder="Second Platform"
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
              />
            </div>
            <div>
              <label className="text-[0.6rem] uppercase text-gray-400 block mb-1">API Subdomain Host</label>
              <input
                required
                value={newPlatHost}
                onChange={(e) => setNewPlatHost(e.target.value)}
                placeholder="sub.api.domain.co.uk"
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
              />
            </div>
            <button type="submit" className="bg-[#00ff88] text-black font-extrabold text-xs uppercase py-2.5 rounded-xl">
              Register Platform
            </button>
          </form>
        )}

        {/* Global Treasury Warning Banner (visible across tabs whenever Master or an enabled Pot warning triggers) */}
        {(() => {
          if (!financeSummary || tab === 'finance') return null;
          const poolLabels: Record<FinancePoolKey, string> = {
            reserve: 'Reserve',
            users: 'Users',
            cashout: 'Cashout',
            arena_held: 'Arena Held',
            third_party: '3P',
            surveys: 'Surveys',
            booster: 'Booster',
            perks: 'Perks',
            arena: 'Arena',
            referrals: 'Referrals',
          };
          const triggeredPots = (
            Object.values(financeSummary.poolThresholds ?? {}) as PoolThresholdState[]
          ).filter((r) => r.enabled && r.status !== 'healthy' && r.status !== 'off');
          const masterAlert = financeSummary.healthStatus !== 'healthy';
          if (!masterAlert && triggeredPots.length === 0) return null;

          const hasEmpty =
            financeSummary.healthStatus === 'empty' || triggeredPots.some((r) => r.status === 'empty');
          const hasLow =
            financeSummary.healthStatus === 'low' || triggeredPots.some((r) => r.status === 'low');

          return (
            <div
              className={`rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
                hasEmpty
                  ? 'bg-red-500/12 border-red-500/45 text-red-100'
                  : hasLow
                    ? 'bg-orange-500/12 border-orange-500/45 text-orange-100'
                    : 'bg-amber-500/12 border-amber-500/45 text-amber-100'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle
                  size={16}
                  className={
                    hasEmpty
                      ? 'text-red-300 shrink-0'
                      : hasLow
                        ? 'text-orange-300 shrink-0'
                        : 'text-amber-300 shrink-0'
                  }
                />
                <div className="text-xs min-w-0">
                  {masterAlert && (
                    <>
                      <strong className="uppercase tracking-wider mr-2">
                        {financeSummary.healthStatus === 'empty'
                          ? 'Treasury Empty'
                          : financeSummary.healthStatus === 'low'
                            ? 'Treasury Low'
                            : 'Treasury Getting Low'}
                      </strong>
                      <span className="font-mono tabular-nums text-gray-200 mr-3">
                        {financeSummary.warningBasis === 'master_balance' ? 'Master Balance' : 'Available Reserve'}:{' '}
                        {financeSummary.currencySymbol}
                        {financeSummary.monitoredBalanceP.toLocaleString()}
                      </span>
                    </>
                  )}
                  {triggeredPots.length > 0 && (
                    <span className="font-mono tabular-nums text-amber-200">
                      {masterAlert ? '· ' : ''}
                      <strong>Pot Alerts:</strong>{' '}
                      {triggeredPots
                        .map(
                          (p) =>
                            `${poolLabels[p.pool] ?? p.pool} (${p.status.replace('_', ' ')}: ${financeSummary.currencySymbol}${p.balanceP.toLocaleString()})`
                        )
                        .join(', ')}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTab('finance')}
                className="px-3 py-1.5 rounded-xl bg-black/40 hover:bg-black/60 border border-white/15 text-xs font-extrabold uppercase text-white whitespace-nowrap shrink-0"
              >
                Open Finance Studio
              </button>
            </div>
          );
        })()}

        {/* Navigation Dropdown Menu (Auto-collapses on selection) */}
        <div ref={tabMenuRef} className="relative inline-block w-full sm:w-auto">
          <button
            type="button"
            aria-expanded={isTabMenuOpen}
            aria-haspopup="listbox"
            onClick={() => setIsTabMenuOpen((open) => !open)}
            className="w-full sm:w-[320px] bg-[#0d0d14] border border-white/15 hover:border-[#eb008b]/60 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 transition-colors"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="p-1.5 rounded-lg bg-[#eb008b]/20 text-[#eb008b] shrink-0">
                <ActiveTabIcon size={15} />
              </span>
              <span className="text-xs font-extrabold uppercase tracking-wider text-white truncate">
                {activeTabInfo.label}
              </span>
            </span>
            <ChevronDown
              size={16}
              className={`text-gray-400 shrink-0 transition-transform duration-200 ${
                isTabMenuOpen ? 'rotate-180 text-[#eb008b]' : ''
              }`}
            />
          </button>

          <AnimatePresence>
            {isTabMenuOpen && (
              <motion.div
                role="listbox"
                aria-label="Admin section navigation"
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="absolute left-0 top-full mt-2 w-full sm:w-[360px] bg-[#0d0d14]/95 backdrop-blur-xl border border-white/15 rounded-2xl p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.8)] z-50 space-y-1"
              >
                {ADMIN_TABS.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        setTab(item.id);
                        setIsTabMenuOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 transition-colors ${
                        active
                          ? 'bg-[#eb008b]/20 text-white border border-[#eb008b]/40'
                          : 'text-gray-300 hover:bg-white/5 hover:text-white border border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span
                          className={`p-1.5 rounded-lg shrink-0 ${
                            active ? 'bg-[#eb008b] text-white' : 'bg-white/5 text-gray-400'
                          }`}
                        >
                          <Icon size={14} />
                        </span>
                        <span className="min-w-0">
                          <span className="text-xs font-extrabold uppercase tracking-wider block truncate">
                            {item.label}
                          </span>
                          <span className="text-[0.65rem] text-gray-400 block truncate">{item.description}</span>
                        </span>
                      </span>
                      {active && <Check size={14} className="text-[#eb008b] shrink-0" />}
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* TAB 1: FEATURES & GLOBAL RATES */}
        {tab === 'configs' && (
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {staff.role === 'super_admin' && (
                  <button
                    onClick={() => setConfigScope('global')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold uppercase flex items-center gap-1.5 border ${
                      isGlobalScope
                        ? 'bg-[#00d4ff]/20 border-[#00d4ff] text-[#00d4ff]'
                        : 'glass-card border-white/10 text-gray-400'
                    }`}
                  >
                    <Globe size={13} /> Global Defaults
                  </button>
                )}
                <button
                  onClick={() => setConfigScope(selectedPlatform)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold uppercase border ${
                    !isGlobalScope
                      ? 'bg-[#b500ff]/20 border-[#b500ff] text-white'
                      : 'glass-card border-white/10 text-gray-400'
                  }`}
                >
                  Platform Overrides ({selectedPlatform.toUpperCase()})
                </button>
                <InfoHint
                  label="Config inheritance scope info"
                  text="Global Defaults apply across every platform unless overridden. Platform Overrides let you customize individual rates or feature gates just for the selected platform."
                />
              </div>

              <div className="flex items-center gap-2">
                {!isGlobalScope &&
                  (Object.keys(platformOverrides.features).length > 0 ||
                    Object.keys(platformOverrides.rates).length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlatformOverrides((prev) => ({ ...prev, features: {}, rates: {} }));
                        setRatesResetTick((t) => t + 1);
                      }}
                      className="glass-card px-3 py-2 rounded-xl text-xs font-bold uppercase text-gray-300 flex items-center gap-1"
                    >
                      <RotateCcw size={13} /> Sync Rates &amp; Gates to Global
                    </button>
                  )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Boosts & Rates Card */}
              <NumericScopeProvider scope={ratesScope}>
              <div className="glass-card-purple p-5 rounded-2xl space-y-4">
                <h3 className="text-sm font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                  <span>{isGlobalScope ? 'Global Boosts & Economy Rates' : `${selectedPlatform.toUpperCase()} Rate Overrides (Global Sync by Default)`}</span>
                  <InfoHint
                    label="Boosts and Economy Rates info"
                    text="Controls baseline survey earning multipliers, referral commission percentages, promotional schedule days, and minimum cashout amounts."
                  />
                </h3>

                {/* Base Boost & Referral % */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Base Boost */}
                  <div className="glass-card p-3 rounded-xl space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                        <span>Base Boost %</span>
                        <InfoHint
                          label="Base Boost percentage info"
                          text="Always-on bonus percentage added to survey payouts before Scheduled Boost, Level passive perks, or User overrides (capped by Max Total Boost % in Social & Guardrails)."
                        />
                      </span>
                      {!isGlobalScope && (
                        hasBaseBoostOverride ? (
                          <button
                            onClick={() => handleResetPlatformRateKey('defaultBoostPct')}
                            className="text-[0.55rem] uppercase font-extrabold text-[#eb008b]"
                          >
                            Reset to Global
                          </button>
                        ) : (
                          <button
                            onClick={() =>
                              setPlatformOverrides((p) => ({
                                ...p,
                                rates: { ...p.rates, defaultBoostPct: globalRates.defaultBoostPct ?? 0 },
                              }))
                            }
                            className="text-[0.55rem] uppercase font-extrabold text-[#00d4ff]"
                          >
                            Global Sync ({globalRates.defaultBoostPct ?? 0}%) · Override
                          </button>
                        )
                      )}
                    </div>
                    {(isGlobalScope || hasBaseBoostOverride) && (
                      <NumericInput
                        min={0}
                        max={500}
                        integer={false}
                        label="Base Boost %"
                        resetToken={`${configScope}-${ratesResetTick}`}
                        value={isGlobalScope ? globalRates.defaultBoostPct ?? 0 : platformOverrides.rates.defaultBoostPct ?? 0}
                        onChangeValue={(val) =>
                          isGlobalScope
                            ? setGlobalRates((prev: any) => ({ ...prev, defaultBoostPct: val }))
                            : setPlatformOverrides((p) => ({
                                ...p,
                                rates: { ...p.rates, defaultBoostPct: val },
                              }))
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-1.5 text-sm outline-none"
                      />
                    )}
                  </div>

                  {/* Referral % */}
                  <div className="glass-card p-3 rounded-xl space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                        <span>Referral %</span>
                        <InfoHint
                          label="Referral commission percentage info"
                          text="Percentage of a referred friend's clean survey earnings credited to their referrer from the Referrals treasury pool."
                        />
                      </span>
                      {!isGlobalScope && (
                        hasReferralOverride ? (
                          <button
                            onClick={() => handleResetPlatformRateKey('referralPct')}
                            className="text-[0.55rem] uppercase font-extrabold text-[#eb008b]"
                          >
                            Reset to Global
                          </button>
                        ) : (
                          <button
                            onClick={() =>
                              setPlatformOverrides((p) => ({
                                ...p,
                                rates: { ...p.rates, referralPct: globalRates.referralPct ?? 15 },
                              }))
                            }
                            className="text-[0.55rem] uppercase font-extrabold text-[#00d4ff]"
                          >
                            Global Sync ({globalRates.referralPct ?? 15}%) · Override
                          </button>
                        )
                      )}
                    </div>
                    {(isGlobalScope || hasReferralOverride) && (
                      <NumericInput
                        min={0}
                        max={100}
                        integer={false}
                        label="Referral %"
                        resetToken={`${configScope}-${ratesResetTick}`}
                        value={isGlobalScope ? globalRates.referralPct ?? 15 : platformOverrides.rates.referralPct ?? 15}
                        onChangeValue={(val) =>
                          isGlobalScope
                            ? setGlobalRates((prev: any) => ({ ...prev, referralPct: val }))
                            : setPlatformOverrides((p) => ({
                                ...p,
                                rates: { ...p.rates, referralPct: val },
                              }))
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-1.5 text-sm outline-none"
                      />
                    )}
                  </div>
                </div>

                {/* Scheduled Boost */}
                <div className="glass-card p-4 rounded-xl space-y-3 border border-[#eb008b]/20">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-extrabold uppercase text-[#eb008b] inline-flex items-center gap-1">
                      <span>Scheduled Boost</span>
                      <InfoHint
                        label="Scheduled Boost info"
                        text="Automatic recurring weekly promo boost on a chosen day (evaluated in the platform's configured Social timezone)."
                      />
                    </span>
                    {!isGlobalScope ? (
                      hasScheduleOverride ? (
                        <button
                          onClick={() => handleResetPlatformRateKey('boostSchedule')}
                          className="text-[0.6rem] uppercase font-extrabold text-[#eb008b]"
                        >
                          Reset to Global Sync
                        </button>
                      ) : (
                        <button
                          onClick={() =>
                            setPlatformOverrides((p) => ({
                              ...p,
                              rates: { ...p.rates, boostSchedule: { ...(globalRates.boostSchedule ?? {}) } },
                            }))
                          }
                          className="text-[0.6rem] uppercase font-extrabold text-[#00d4ff]"
                        >
                          Global Sync ({globalRates.boostSchedule?.enabled ? `${globalRates.boostSchedule.pct}% ${DAY_NAMES[globalRates.boostSchedule.dayOfWeek ?? 1]}` : 'Off'}) · Override
                        </button>
                      )
                    ) : (
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={Boolean(globalRates.boostSchedule?.enabled)}
                          onChange={(e) =>
                            setGlobalRates({
                              ...globalRates,
                              boostSchedule: { ...(globalRates.boostSchedule ?? {}), enabled: e.target.checked },
                            })
                          }
                        />
                        Enabled
                      </label>
                    )}
                  </div>

                  {(isGlobalScope || hasScheduleOverride) && (() => {
                    const sched = isGlobalScope ? globalRates.boostSchedule : platformOverrides.rates.boostSchedule;
                    const updateSched = (patch: Record<string, unknown>) => {
                      if (isGlobalScope) {
                        setGlobalRates({ ...globalRates, boostSchedule: { ...(globalRates.boostSchedule ?? {}), ...patch } });
                      } else {
                        setPlatformOverrides((p) => ({
                          ...p,
                          rates: { ...p.rates, boostSchedule: { ...(p.rates.boostSchedule ?? {}), ...patch } },
                        }));
                      }
                    };
                    return (
                      <>
                        {!isGlobalScope && (
                          <label className="flex items-center gap-2 text-xs">
                            <input
                              type="checkbox"
                              checked={Boolean(sched?.enabled)}
                              onChange={(e) => updateSched({ enabled: e.target.checked })}
                            />
                            Enabled on {selectedPlatform.toUpperCase()}
                          </label>
                        )}
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-[0.6rem] uppercase text-gray-400 flex items-center gap-1 mb-1">
                              <span>Day of Week</span>
                              <InfoHint label="Scheduled boost day info" text="Calendar day when the weekly scheduled boost banner and multiplier activate." />
                            </label>
                            <select
                              value={sched?.dayOfWeek ?? 1}
                              onChange={(e) => updateSched({ dayOfWeek: Number(e.target.value) })}
                              className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
                            >
                              {DAY_NAMES.map((d, idx) => (
                                <option key={d} value={idx}>
                                  {d}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[0.6rem] uppercase text-gray-400 flex items-center gap-1 mb-1">
                              <span>Scheduled Boost %</span>
                              <InfoHint label="Scheduled boost percentage info" text="Extra percentage added on the active day for users meeting Min Eligible Level." />
                            </label>
                            <NumericInput
                              min={0}
                              max={500}
                              integer={false}
                              label="Scheduled Boost %"
                              resetToken={`${configScope}-${ratesResetTick}`}
                              value={sched?.pct ?? 10}
                              onChangeValue={(val) => updateSched({ pct: val })}
                              className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-[0.6rem] uppercase text-gray-400 flex items-center gap-1 mb-1">
                              <span>Promo Label</span>
                              <InfoHint label="Promo Label info" text="Short badge text displayed to users in the Earn header while the scheduled boost is active." />
                            </label>
                            <input
                              value={sched?.label ?? ''}
                              onChange={(e) => updateSched({ label: e.target.value })}
                              className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
                            />
                          </div>
                          <div>
                            <label className="text-[0.6rem] uppercase text-gray-400 flex items-center gap-1 mb-1">
                              <span>Min Eligible Level</span>
                              <InfoHint label="Scheduled boost min level info" text="Minimum user pass level required to receive the scheduled boost." />
                            </label>
                            <NumericInput
                              min={1}
                              max={100}
                              label="Min Eligible Level"
                              resetToken={`${configScope}-${ratesResetTick}`}
                              value={sched?.minLevel ?? 1}
                              onChangeValue={(val) => updateSched({ minLevel: val })}
                              className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
                            />
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>

                {/* Payout Minimums */}
                <div className="glass-card p-4 rounded-xl space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                      <span>Minimum Payout Thresholds (P)</span>
                      <InfoHint
                        label="Minimum Payout Thresholds info"
                        text="Minimum points balance required to submit a withdrawal request per method (before any active Level Studio cashout-threshold discounts)."
                      />
                    </span>
                    {!isGlobalScope && (
                      hasMinsOverride ? (
                        <button
                          onClick={() => handleResetPlatformRateKey('payoutMinimums')}
                          className="text-[0.55rem] uppercase font-extrabold text-[#eb008b]"
                        >
                          Reset to Global Sync
                        </button>
                      ) : (
                        <button
                          onClick={() =>
                            setPlatformOverrides((p) => ({
                              ...p,
                              rates: { ...p.rates, payoutMinimums: { ...(globalRates.payoutMinimums ?? {}) } },
                            }))
                          }
                          className="text-[0.55rem] uppercase font-extrabold text-[#00d4ff]"
                        >
                          Global Sync ({globalRates.payoutMinimums?.paypal}/{globalRates.payoutMinimums?.bank}/{globalRates.payoutMinimums?.crypto}) · Override
                        </button>
                      )
                    )}
                  </div>
                  {(isGlobalScope || hasMinsOverride) && (
                    <div className="grid grid-cols-3 gap-2">
                      {(['paypal', 'bank', 'crypto'] as const).map((m) => {
                        const minsObj = isGlobalScope ? globalRates.payoutMinimums : platformOverrides.rates.payoutMinimums;
                        return (
                          <div key={m}>
                            <span className="text-[0.55rem] uppercase text-gray-500 block">{m}</span>
                            <NumericInput
                              min={0}
                              label={`${m.toUpperCase()} Minimum Payout`}
                              resetToken={`${configScope}-${ratesResetTick}`}
                              value={minsObj?.[m] ?? 500}
                              onChangeValue={(val) =>
                                isGlobalScope
                                  ? setGlobalRates((prev: any) => ({
                                      ...prev,
                                      payoutMinimums: { ...(prev.payoutMinimums ?? {}), [m]: val },
                                    }))
                                  : setPlatformOverrides((p) => ({
                                      ...p,
                                      rates: {
                                        ...p.rates,
                                        payoutMinimums: { ...(p.rates.payoutMinimums ?? {}), [m]: val },
                                      },
                                    }))
                              }
                              className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 3P Survey XP moved to Surveys -> Third-Party (3P) */}
                <div className="glass-card p-4 rounded-xl flex items-center justify-between gap-3 border border-white/10">
                  <div>
                    <span className="text-xs font-bold text-white block">3P Survey XP &amp; Providers</span>
                    <span className="text-xs text-gray-400">
                      Master 3P XP, per-provider overrides, and postback logs live in the Surveys tab.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSurveysSubTab('third_party');
                      setTab('surveys');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#00d4ff]/15 text-[#00d4ff] text-xs font-semibold hover:bg-[#00d4ff]/25 transition-colors whitespace-nowrap shrink-0"
                  >
                    Open 3P Surveys
                  </button>
                </div>
                {/* Social & Guardrails shortcut */}
                <div className="glass-card p-4 rounded-xl flex items-center justify-between gap-3 border border-white/10">
                  <div>
                    <span className="text-xs font-bold text-white block">Social &amp; Guardrails</span>
                    <span className="text-xs text-gray-400">
                      Reset cadences, stacking ceilings, pool floors, community caps &amp; leaderboards live in their own tab.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('social')}
                    className="px-3 py-1.5 rounded-lg bg-[#00d4ff]/15 text-[#00d4ff] text-xs font-semibold hover:bg-[#00d4ff]/25 transition-colors whitespace-nowrap shrink-0"
                  >
                    Open Guardrails
                  </button>
                </div>
              </div>
              </NumericScopeProvider>

              {/* Feature Display Controls Card */}
              <div className="glass-card-purple p-5 rounded-2xl space-y-3">
                <h3 className="text-sm font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                  <span>{isGlobalScope ? 'Global Feature Gates' : `${selectedPlatform.toUpperCase()} Feature Gates (Global Sync by Default)`}</span>
                  <InfoHint
                    label="Feature Gates info"
                    text="Controls UI visibility per section or tool: Display = unlocked & usable, Disabled = visible with an optional Lock Message banner, Hidden = completely removed from navigation."
                  />
                </h3>
                <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                  {(Object.entries(globalFeatures) as [string, FeatureSettings][]).map(([key, gSetting]) => {
                    const pOverride = platformOverrides.features[key];
                    const isOverridden = !isGlobalScope && Boolean(pOverride);
                    const activeSetting = isGlobalScope ? gSetting : pOverride ?? gSetting;

                    return (
                      <div
                        key={key}
                        className={`p-3 rounded-xl flex flex-wrap items-center justify-between gap-2 border ${
                          isOverridden ? 'glass-card-pink border-[#eb008b]/40' : 'glass-card border-white/10'
                        }`}
                      >
                        <div>
                          <span className="text-xs font-mono text-gray-200 block">{key}</span>
                          {!isGlobalScope && (
                            <span className={`text-[0.55rem] uppercase font-extrabold ${isOverridden ? 'text-[#eb008b]' : 'text-[#00d4ff]'}`}>
                              {isOverridden ? 'Overridden on Platform' : `Global Sync (${gSetting.type})`}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {isGlobalScope ? (
                            <select
                              value={gSetting.type}
                              onChange={(e) =>
                                setGlobalFeatures({
                                  ...globalFeatures,
                                  [key]: { ...gSetting, type: e.target.value as DisplayType },
                                })
                              }
                              className="bg-black/50 border border-white/15 rounded-lg px-2 py-1 text-xs uppercase font-bold"
                            >
                              <option value="display">Display</option>
                              <option value="disabled">Disabled</option>
                              <option value="hidden">Hidden</option>
                            </select>
                          ) : (
                            <select
                              value={pOverride ? pOverride.type : 'global_sync'}
                              onChange={(e) => handlePlatformFeatureSelect(key, e.target.value)}
                              className="bg-black/50 border border-white/15 rounded-lg px-2 py-1 text-xs uppercase font-bold"
                            >
                              <option value="global_sync">Global Sync ({gSetting.type})</option>
                              <option value="display">Override: Display</option>
                              <option value="disabled">Override: Disabled</option>
                              <option value="hidden">Override: Hidden</option>
                            </select>
                          )}

                          {/* Show lock message input ONLY when editing Global directly or explicitly overridden as Disabled */}
                          {((isGlobalScope && gSetting.type === 'disabled') || (isOverridden && activeSetting.type === 'disabled')) && (
                            <input
                              value={activeSetting.unlockRequirement ?? ''}
                              onChange={(e) => {
                                const msg = e.target.value;
                                if (isGlobalScope) {
                                  setGlobalFeatures({
                                    ...globalFeatures,
                                    [key]: { ...gSetting, unlockRequirement: msg },
                                  });
                                } else {
                                  setPlatformOverrides((prev) => ({
                                    ...prev,
                                    features: {
                                      ...prev.features,
                                      [key]: { ...(prev.features[key] ?? { type: 'disabled' }), unlockRequirement: msg },
                                    },
                                  }));
                                }
                              }}
                              placeholder="Lock message"
                              className="w-32 bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs outline-none"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 1A-2: DEDICATED SOCIAL & GUARDRAILS PAGE */}
        {tab === 'social' && (
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {staff.role === 'super_admin' && (
                  <button
                    type="button"
                    onClick={() => setConfigScope('global')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold uppercase flex items-center gap-1.5 border ${
                      isGlobalScope
                        ? 'bg-[#00d4ff]/20 border-[#00d4ff] text-[#00d4ff]'
                        : 'glass-card border-white/10 text-gray-400'
                    }`}
                  >
                    <Globe size={13} /> Global Defaults
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfigScope(selectedPlatform)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold uppercase border ${
                    !isGlobalScope
                      ? 'bg-[#b500ff]/20 border-[#b500ff] text-white'
                      : 'glass-card border-white/10 text-gray-400'
                  }`}
                >
                  Platform Overrides ({selectedPlatform.toUpperCase()})
                </button>
                <InfoHint
                  label="Social & Guardrails inheritance info"
                  text="Global Defaults set baseline guardrails across every platform. Platform Overrides let you override specific Social & Guardrails cards just for the active platform."
                />
              </div>

              <div className="flex items-center gap-2">
                {!isGlobalScope && Object.keys(platformOverrides.social).length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPlatformOverrides((prev) => ({ ...prev, social: {} }))}
                    className="glass-card px-3 py-2 rounded-xl text-xs font-bold uppercase text-gray-300 flex items-center gap-1"
                  >
                    <RotateCcw size={13} /> Sync Social to Global
                  </button>
                )}
              </div>
            </div>

            <NumericScopeProvider scope={ratesScope}>
              <SocialConfigSection
                defaultExpanded
                isGlobalScope={isGlobalScope}
                selectedPlatform={selectedPlatform}
                globalSocial={globalSocial}
                platformSocialOverrides={platformOverrides.social}
                onChangeGlobalSocial={setGlobalSocial}
                onChangePlatformSocial={(nextSocial) =>
                  setPlatformOverrides((prev) => ({
                    ...prev,
                    social: nextSocial,
                  }))
                }
              />
            </NumericScopeProvider>
          </div>
        )}

        {/* TAB 1B: FINANCE & TREASURY STUDIO */}
        {tab === 'finance' && (
          <PlatformFinanceStudio
            selectedPlatform={selectedPlatform}
            canManageTreasury={staff.role === 'super_admin' || staff.role === 'platform_admin'}
            onNotify={onNotify}
            onSummaryUpdated={setFinanceSummary}
          />
        )}

        {/* TAB 1C: ANALYTICS & TELEMETRY STUDIO */}
        {tab === 'analytics' && (
          <AdminAnalyticsStudio
            selectedPlatform={selectedPlatform}
            isSuperAdmin={staff.role === 'super_admin'}
            onSelectPlatform={(pid) => setSelectedPlatform(pid)}
            onNotify={onNotify}
          />
        )}

        {/* TAB 1D: CHALLENGE ARENA CORE STUDIO */}
        {tab === 'arena' && (
          <ArenaStudio
            selectedPlatform={selectedPlatform}
            canManageArena={staff.role === 'super_admin' || staff.role === 'platform_admin' || staff.role === 'maintainer'}
            onNotify={onNotify}
            onTreasuryMutated={() => {
              dataService.getAdminFinance(selectedPlatform, { limit: 10 }).then(setFinanceSummary).catch(() => {});
            }}
          />
        )}

        {/* TAB 2A: UNIFIED SURVEYS STUDIO (Internal + Third-Party 3P) */}
        {tab === 'surveys' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 bg-white/5 border border-white/10 rounded-xl">
                <button
                  type="button"
                  onClick={() => setSurveysSubTab('internal')}
                  className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    surveysSubTab === 'internal'
                      ? 'bg-[#00d4ff]/20 text-[#00d4ff]'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Internal Surveys
                </button>
                <button
                  type="button"
                  onClick={() => setSurveysSubTab('third_party')}
                  className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    surveysSubTab === 'third_party'
                      ? 'bg-[#00d4ff]/20 text-[#00d4ff]'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Third-Party (3P)
                </button>
              </div>
              <span className="text-xs text-gray-500">
                {surveysSubTab === 'internal'
                  ? 'Owned smart surveys, screeners & quotas'
                  : 'Partner routers, Master/Provider XP & postbacks'}
              </span>
            </div>

            {surveysSubTab === 'internal' ? (
              <InternalSurveyStudio
                selectedPlatform={selectedPlatform}
                staffRole={staff.role}
                onNotify={onNotify}
              />
            ) : (
              <ThirdPartySurveyStudio
                platforms={platforms}
                selectedPlatform={selectedPlatform}
                staffRole={staff.role}
                onSelectPlatform={(pid) => setSelectedPlatform(pid)}
                onNotify={onNotify}
              />
            )}
          </div>
        )}

        {/* TAB 2: PERKS & MISSIONS */}
        {tab === 'perks' && (
          <PerkStudio
            selectedPlatform={selectedPlatform}
            perks={perks}
            availableDropTables={(
              platformOverrides.social?.drops?.tables ??
              globalSocial.drops?.tables ??
              []
            ).map((t) => ({ key: t.key, label: t.label }))}
            arenaEnabled={
              (platformOverrides.features?.['section.arena']?.type ??
                globalFeatures?.['section.arena']?.type ??
                'display') !== 'hidden'
            }
            onRefresh={async () => {
              const updated = await dataService.getAdminPerks(selectedPlatform);
              setPerks(updated);
            }}
            onNotify={onNotify}
          />
        )}

        {/* TAB 2B: LEVEL STUDIO */}
        {tab === 'levels' && (
          <LevelStudio selectedPlatform={selectedPlatform} onNotify={onNotify} />
        )}

        {/* TAB 3: USERS & PER-USER OVERRIDES */}
        {tab === 'users' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 glass-card-purple p-4 rounded-2xl space-y-3">
              <div className="flex gap-2">
                <div className="flex items-center gap-2 bg-black/40 border border-white/10 rounded-xl px-3 py-2 flex-grow">
                  <Search size={14} className="text-gray-500" />
                  <input
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search email or username..."
                    className="bg-transparent text-xs text-white w-full outline-none"
                  />
                </div>
                <button
                  onClick={() => dataService.getAdminUsers(selectedPlatform, userSearch).then(setUsers)}
                  className="glass-card px-3 rounded-xl text-xs font-bold uppercase"
                >
                  Go
                </button>
              </div>

              <div className="space-y-2 max-h-[500px] overflow-y-auto">
                {users.length === 0 && (
                  <p className="text-xs text-gray-500 py-6 text-center">No registered users on {selectedPlatform} yet.</p>
                )}
                {users.map((u) => (
                  <button
                    key={u.id}
                    onClick={() => inspectUser(u.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors flex justify-between items-center gap-3 ${
                      selectedUserDetail?.user?.id === u.id
                        ? 'bg-[#eb008b]/15 border-[#eb008b]'
                        : 'glass-card border-white/5 hover:border-white/20'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-extrabold text-white">{u.username}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[0.55rem] font-extrabold uppercase ${riskBadgeClass(u.riskStatus)}`}
                        >
                          {formatRiskLabel(u.riskStatus)}
                        </span>
                        {u.payoutHold && (
                          <span className="px-1.5 py-0.5 rounded border bg-red-500/15 border-red-500/30 text-red-300 text-[0.55rem] font-extrabold uppercase">
                            Payout Hold
                          </span>
                        )}
                      </div>
                      <span className="text-[0.65rem] text-gray-400 block truncate">{u.email}</span>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-xs font-extrabold text-[#00ff88] font-mono tabular-nums block">
                        P{u.balance}
                      </span>
                      <span className="text-[0.55rem] font-mono tabular-nums text-gray-400 block">
                        Profile {u.profileCompletenessPct ?? 0}%
                      </span>
                      {u.hasOverrides && (
                        <span className="text-[0.55rem] font-extrabold uppercase text-[#00d4ff] block">Overrides</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 glass-card-purple p-5 rounded-2xl">
              {!selectedUserDetail ? (
                <div className="h-full flex items-center justify-center text-xs text-gray-500 py-16">
                  Select a user to inspect risk telemetry, resolved config, per-user overrides, or ledger balance.
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="flex flex-wrap justify-between items-start gap-3 border-b border-white/10 pb-4">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-extrabold text-white">
                          {selectedUserDetail.user.username} ({selectedUserDetail.user.email})
                        </h3>
                        {selectedUserDetail.riskSummary && (
                          <span
                            className={`px-2 py-0.5 rounded border text-[0.6rem] font-extrabold uppercase ${riskBadgeClass(
                              selectedUserDetail.riskSummary.profile.riskStatus
                            )}`}
                          >
                            {formatRiskLabel(selectedUserDetail.riskSummary.profile.riskStatus)} · Score{' '}
                            {selectedUserDetail.riskSummary.profile.riskScore}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400 mt-1 font-mono tabular-nums">
                        Balance: <strong className="text-[#00ff88]">P{selectedUserDetail.user.balance}</strong> · XP:{' '}
                        <strong>{selectedUserDetail.user.xp}</strong> (LVL {selectedUserDetail.user.level}) · Profile:{' '}
                        <strong className="text-[#00d4ff]">
                          {selectedUserDetail.user.profileCompletenessPct ?? 0}%
                        </strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {staff.role === 'super_admin' && (
                        <button
                          type="button"
                          disabled={resettingPassword}
                          onClick={handleResetUserPassword}
                          className="text-[0.65rem] font-extrabold uppercase text-amber-300 border border-amber-500/30 hover:bg-amber-500/15 flex items-center gap-1.5 glass-card px-2.5 py-1.5 rounded-lg disabled:opacity-50 transition-colors"
                        >
                          <KeyRound size={12} /> {resettingPassword ? 'Resetting...' : 'Reset Password'}
                        </button>
                      )}
                      {(draftUserOverrides.boostActive || Object.keys(draftUserOverrides.displaySettings).length > 0) && (
                        <button
                          type="button"
                          onClick={() => {
                            setDraftUserOverrides({
                              boostActive: false,
                              boostValue: '',
                              reason: '',
                              displaySettings: {},
                            });
                          }}
                          className="text-[0.65rem] font-extrabold uppercase text-red-400 flex items-center gap-1 glass-card px-2.5 py-1.5 rounded-lg"
                        >
                          <RotateCcw size={12} /> Sync All to Platform
                        </button>
                      )}
                    </div>
                  </div>

                  {generatedPasswordResult?.userId === selectedUserDetail.user.id && (
                    <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-[0.6rem] font-extrabold uppercase tracking-wider text-amber-300 block">
                          Temporary Password Generated
                        </span>
                        <code className="text-sm font-mono font-bold text-white select-all break-all mt-1 block">
                          {generatedPasswordResult.password}
                        </code>
                        <span className="text-[0.65rem] text-gray-400 block mt-1">
                          Active user sessions were signed out. Copy and share this password once—it will not be shown again.
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleCopyGeneratedPassword}
                          className="px-3 py-1.5 rounded-lg bg-[#00d4ff]/20 border border-[#00d4ff]/40 text-[#00d4ff] text-xs font-extrabold uppercase flex items-center gap-1.5 hover:bg-[#00d4ff]/30 transition-colors"
                        >
                          {copiedGeneratedPassword ? <Check size={13} /> : <Copy size={13} />}
                          {copiedGeneratedPassword ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          aria-label="Dismiss generated password"
                          onClick={() => {
                            setGeneratedPasswordResult(null);
                            setCopiedGeneratedPassword(false);
                          }}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-colors"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Risk & Fraud Telemetry Panel (Single Elevation) */}
                  {selectedUserDetail.riskSummary && (() => {
                    const risk: UserRiskSummary = selectedUserDetail.riskSummary;
                    const isBlocked =
                      selectedUserDetail.user.status === 'suspended' ||
                      selectedUserDetail.user.status === 'blocked' ||
                      risk.profile.riskStatus === 'blocked';
                    return (
                      <div className="bg-[#0d0d14] border border-white/10 rounded-xl p-4 space-y-4">
                        <div className="flex flex-wrap justify-between items-center gap-2 border-b border-white/10 pb-3">
                          <div className="flex items-center gap-2">
                            <ShieldAlert size={15} className="text-[#eb008b]" />
                            <span className="text-xs font-extrabold uppercase text-white inline-flex items-center gap-1.5">
                              <span>Risk &amp; Fraud Telemetry</span>
                              <InfoHint
                                label="Risk and Fraud Telemetry info"
                                text="Live risk profile (Score, IP/device matches, and automated fraud signals). Watchlist and Held accounts can still be inspected or promoted to Fraud Investigations."
                              />
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[0.6rem] font-mono text-gray-400">
                            <span>Country: {risk.profile.lastCountry || '—'}</span>
                            <span>TZ: {risk.profile.lastTimezone || '—'}</span>
                            <span>Subnet: {risk.profile.lastIpSubnet || '—'}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setFraudFocusUserId(selectedUserDetail.user.id);
                                setTab('fraud');
                              }}
                              className="px-2 py-0.5 rounded bg-[#eb008b]/15 border border-[#eb008b]/30 text-[#eb008b] font-sans font-extrabold uppercase hover:bg-[#eb008b]/25"
                            >
                              Investigate →
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div className="bg-black/40 border border-white/10 rounded-lg p-2.5">
                            <span className="text-[0.55rem] uppercase text-gray-400 inline-flex items-center gap-1">
                              <span>Known IPs</span>
                              <InfoHint label="Known IPs info" text="Distinct hashed/observed IP addresses recorded for this account." />
                            </span>
                            <span className="text-sm font-extrabold font-mono tabular-nums text-white block">
                              {risk.counters.knownIps}
                            </span>
                          </div>
                          <div className="bg-black/40 border border-white/10 rounded-lg p-2.5">
                            <span className="text-[0.55rem] uppercase text-gray-400 inline-flex items-center gap-1">
                              <span>Devices</span>
                              <InfoHint label="Devices info" text="Distinct browser/device fingerprint hashes linked to this user's sessions." />
                            </span>
                            <span className="text-sm font-extrabold font-mono tabular-nums text-white block">
                              {risk.counters.knownDevices}
                            </span>
                          </div>
                          <div className="bg-black/40 border border-white/10 rounded-lg p-2.5">
                            <span className="text-[0.55rem] uppercase text-gray-400 inline-flex items-center gap-1">
                              <span>Matched Accts</span>
                              <InfoHint label="Matched accounts info" text="Other platform accounts sharing at least one IP, subnet, or device fingerprint with this user." />
                            </span>
                            <span
                              className={`text-sm font-extrabold font-mono tabular-nums block ${
                                risk.counters.matchedAccounts > 0 ? 'text-amber-300' : 'text-white'
                              }`}
                            >
                              {risk.counters.matchedAccounts}
                            </span>
                          </div>
                          <div className="bg-black/40 border border-white/10 rounded-lg p-2.5">
                            <span className="text-[0.55rem] uppercase text-gray-400 inline-flex items-center gap-1">
                              <span>Active Signals</span>
                              <InfoHint label="Active Signals info" text="Unresolved automated fraud or velocity flags contributing to this account's Risk Score." />
                            </span>
                            <span
                              className={`text-sm font-extrabold font-mono tabular-nums block ${
                                risk.counters.activeSignals > 0 ? 'text-[#eb008b]' : 'text-white'
                              }`}
                            >
                              {risk.counters.activeSignals}
                            </span>
                          </div>
                        </div>

                        {/* Staff Risk Controls */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[0.6rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
                              <span>Risk Actions</span>
                              <InfoHint
                                label="User Risk Actions info"
                                text="Clear Signals resets unresolved flags to Clear; Watchlist marks for monitoring; Hold Payouts blocks cashouts while letting the account earn; Block Account suspends login and access."
                              />
                            </span>
                          </div>
                          <input
                            value={riskActionReason}
                            onChange={(e) => setRiskActionReason(e.target.value)}
                            placeholder="Optional audit note for risk decision..."
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white outline-none"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={riskActionLoading}
                              onClick={() => handleRiskAction('clear')}
                              className="px-3 py-1.5 rounded-lg bg-[#00ff88]/15 border border-[#00ff88]/30 text-[#00ff88] text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                            >
                              Clear Signals
                            </button>
                            <button
                              type="button"
                              disabled={riskActionLoading}
                              onClick={() => handleRiskAction('watchlist')}
                              className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                            >
                              Watchlist
                            </button>
                            {risk.profile.payoutHold ? (
                              <button
                                type="button"
                                disabled={riskActionLoading}
                                onClick={() => handleRiskAction('release_payouts')}
                                className="px-3 py-1.5 rounded-lg bg-[#00d4ff]/15 border border-[#00d4ff]/30 text-[#00d4ff] text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                              >
                                Release Payouts
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={riskActionLoading}
                                onClick={() => handleRiskAction('hold_payouts')}
                                className="px-3 py-1.5 rounded-lg bg-orange-500/15 border border-orange-500/30 text-orange-300 text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                              >
                                Hold Payouts
                              </button>
                            )}
                            {isBlocked ? (
                              <button
                                type="button"
                                disabled={riskActionLoading}
                                onClick={() => handleRiskAction('unblock')}
                                className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/20 text-white text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                              >
                                Unblock Account
                              </button>
                            ) : confirmBlockUserId === selectedUserDetail.user.id ? (
                              <span className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={riskActionLoading}
                                  onClick={() => handleRiskAction('block')}
                                  className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-[0.65rem] font-extrabold uppercase"
                                >
                                  Confirm Block
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmBlockUserId(null)}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/10 text-gray-300 text-[0.65rem] font-bold uppercase"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={riskActionLoading}
                                onClick={() => setConfirmBlockUserId(selectedUserDetail.user.id)}
                                className="px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-400 text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                              >
                                Block Account
                              </button>
                            )}
                          </div>
                        </div>

                        {risk.matchedAccounts.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="text-[0.6rem] uppercase font-bold text-amber-300 block">
                              Matched Accounts (Shared IP / Device)
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {risk.matchedAccounts.map((m) => (
                                <button
                                  key={`${m.id}-${m.matchType}`}
                                  type="button"
                                  onClick={() => inspectUser(m.id)}
                                  className="px-2.5 py-1 rounded-lg bg-black/40 border border-amber-500/30 text-[0.65rem] text-gray-200 hover:border-amber-400"
                                >
                                  <strong>{m.username}</strong> ({m.matchType})
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {risk.signals.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">
                              Fraud Signals ({risk.signals.length})
                            </span>
                            <div className="space-y-1 max-h-36 overflow-y-auto">
                              {risk.signals.map((sig) => (
                                <div
                                  key={sig.id}
                                  className="flex flex-wrap justify-between items-center gap-2 bg-black/40 border border-white/5 rounded-lg px-2.5 py-1.5 text-[0.65rem]"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="uppercase font-mono text-[0.55rem] px-1.5 py-0.5 rounded bg-white/5 text-gray-300">
                                      {sig.source}
                                    </span>
                                    <span className="font-bold text-white">{sig.signalCode}</span>
                                    {sig.resolvedAt && <span className="text-[#00ff88] uppercase">(Resolved)</span>}
                                  </div>
                                  <span className="font-mono tabular-nums text-gray-400">
                                    +{sig.scoreDelta} · {new Date(sig.createdAt).toLocaleString()}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {risk.events.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">
                              Recent Security Events ({risk.events.length})
                            </span>
                            <div className="overflow-x-auto max-h-48 overflow-y-auto">
                              <table className="w-full text-left text-[0.65rem]">
                                <thead>
                                  <tr className="border-b border-white/10 text-gray-500 uppercase">
                                    <th className="py-1.5 pr-2">Event</th>
                                    <th className="py-1.5 pr-2">IP / Subnet</th>
                                    <th className="py-1.5 pr-2">Geo / TZ</th>
                                    <th className="py-1.5 pr-2">Device</th>
                                    <th className="py-1.5 text-right">Time</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                                  {risk.events.slice(0, 10).map((ev) => (
                                    <tr key={ev.id}>
                                      <td className="py-1.5 pr-2 font-sans font-bold text-gray-200">{ev.eventType}</td>
                                      <td className="py-1.5 pr-2 text-gray-300">
                                        {ev.ipAddress || '—'} {ev.ipSubnet ? `(${ev.ipSubnet})` : ''}
                                      </td>
                                      <td className="py-1.5 pr-2 text-gray-400">
                                        {ev.countryCode || '—'} · {ev.timezone || '—'}
                                      </td>
                                      <td className="py-1.5 pr-2 text-gray-400">{ev.deviceHashPrefix || '—'}</td>
                                      <td className="py-1.5 text-right text-gray-500">
                                        {new Date(ev.createdAt).toLocaleString()}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {selectedUserDetail.publicProfile && (
                    <AdminUserPublicProfilePanel
                      platformId={selectedPlatform}
                      userId={selectedUserDetail.user.id}
                      profile={selectedUserDetail.publicProfile}
                      canEdit={
                        staff.role === 'super_admin' ||
                        staff.role === 'platform_admin' ||
                        staff.role === 'maintainer'
                      }
                      onUpdated={(nextProfile) =>
                        setSelectedUserDetail((prev: any) =>
                          prev ? { ...prev, publicProfile: nextProfile } : prev
                        )
                      }
                      onNotify={onNotify}
                    />
                  )}

                  {/* Boost Override (Platform Sync by Default) */}
                  <div className="glass-card p-4 rounded-xl space-y-3">
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-xs font-extrabold uppercase text-[#00d4ff] inline-flex items-center gap-1.5">
                        <span>User Boost %</span>
                        <InfoHint
                          label="Per-user Boost % override info"
                          text="Overrides the platform Base Boost % specifically for this user (for VIP rewards or support compensation). Still respects Max Total Boost % ceiling."
                        />
                      </span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[0.6rem] font-extrabold uppercase px-2 py-0.5 rounded ${
                            draftUserOverrides.boostActive
                              ? 'bg-[#eb008b]/20 text-[#eb008b]'
                              : 'bg-white/10 text-gray-300'
                          }`}
                        >
                          {draftUserOverrides.boostActive
                            ? `Override (${draftUserOverrides.boostValue || 0}%)`
                            : `Platform Sync (${selectedUserDetail.config.annotated.boostPct.platformValue ?? selectedUserDetail.config.annotated.boostPct.value}%)`}
                        </span>
                        {!draftUserOverrides.boostActive ? (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftUserOverrides((prev) => ({
                                ...prev,
                                boostActive: true,
                                boostValue: String(
                                  selectedUserDetail.config.annotated.boostPct.platformValue ??
                                    selectedUserDetail.config.annotated.boostPct.value ??
                                    0
                                ),
                              }))
                            }
                            className="text-[0.6rem] font-extrabold uppercase text-[#00d4ff]"
                          >
                            Override
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftUserOverrides((prev) => ({
                                ...prev,
                                boostActive: false,
                                boostValue: '',
                                reason: '',
                              }))
                            }
                            className="text-[0.6rem] font-extrabold uppercase text-[#eb008b]"
                          >
                            Reset to Platform Sync
                          </button>
                        )}
                      </div>
                    </div>

                    {draftUserOverrides.boostActive && (
                      <div className="flex flex-wrap gap-2">
                        <NumericInput
                          allowEmpty
                          min={0}
                          max={500}
                          integer={false}
                          label="User Boost Override %"
                          value={
                            draftUserOverrides.boostValue.trim() === ''
                              ? null
                              : Number(draftUserOverrides.boostValue)
                          }
                          onChangeValue={(v) =>
                            setDraftUserOverrides((prev) => ({ ...prev, boostValue: String(v) }))
                          }
                          onEmpty={() =>
                            setDraftUserOverrides((prev) => ({ ...prev, boostValue: '' }))
                          }
                          placeholder={`Platform: ${selectedUserDetail.config.annotated.boostPct.platformValue ?? 0}%`}
                          className="w-28 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs tabular-nums outline-none"
                        />
                        <input
                          value={draftUserOverrides.reason}
                          onChange={(e) =>
                            setDraftUserOverrides((prev) => ({ ...prev, reason: e.target.value }))
                          }
                          placeholder="Reason (e.g. VIP 15% perk)"
                          className="flex-grow bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {/* Per-User Feature Overrides (Platform Sync by Default) */}
                  <div className="glass-card p-4 rounded-xl space-y-2">
                    <span className="text-xs font-extrabold uppercase text-[#00d4ff] inline-flex items-center gap-1.5 mb-2">
                      <span>Feature Access (Platform Sync by Default)</span>
                      <InfoHint
                        label="Per-user Feature Access info"
                        text="Overrides Global/Platform feature gates just for this account. Platform Sync follows normal platform rules; Disabled shows a Lock Message; Hidden removes the tab/tool."
                      />
                    </span>
                    <div className="space-y-1.5 max-h-64 overflow-y-auto">
                      {Object.entries(selectedUserDetail.config.annotated.displaySettings).map(([key, info]: [string, any]) => {
                        const draftOverride = draftUserOverrides.displaySettings[key];
                        const isOverridden = Boolean(draftOverride);
                        const inheritedType = info.platformValue?.type ?? info.globalValue?.type ?? 'display';
                        return (
                          <div
                            key={key}
                            className={`flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg border ${
                              isOverridden ? 'bg-[#eb008b]/10 border-[#eb008b]/30' : 'bg-black/30 border-white/5'
                            }`}
                          >
                            <div>
                              <span className="font-mono text-gray-200">{key}</span>
                              <span className={`ml-2 text-[0.55rem] uppercase font-extrabold ${isOverridden ? 'text-[#eb008b]' : 'text-[#00d4ff]'}`}>
                                {isOverridden ? 'Overridden' : `Platform Sync (${inheritedType})`}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <select
                                value={isOverridden ? draftOverride.type : 'platform_sync'}
                                onChange={(e) => handleUserFeatureChange(key, e.target.value, info.value?.unlockRequirement)}
                                className="bg-black/60 border border-white/15 rounded px-2 py-1 text-[0.65rem] uppercase font-bold"
                              >
                                <option value="platform_sync">Platform Sync ({inheritedType})</option>
                                <option value="display">Override: Display</option>
                                <option value="disabled">Override: Disabled</option>
                                <option value="hidden">Override: Hidden</option>
                              </select>
                              {isOverridden && draftOverride.type === 'disabled' && (
                                <input
                                  value={draftOverride.unlockRequirement ?? ''}
                                  onChange={(e) => {
                                    const msg = e.target.value;
                                    setDraftUserOverrides((prev) => ({
                                      ...prev,
                                      displaySettings: {
                                        ...prev.displaySettings,
                                        [key]: {
                                          ...(prev.displaySettings[key] ?? { type: 'disabled' }),
                                          unlockRequirement: msg,
                                        },
                                      },
                                    }));
                                  }}
                                  placeholder="Lock message"
                                  className="w-28 bg-black/40 border border-white/10 rounded px-2 py-1 text-[0.65rem] outline-none"
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Manual Ledger Adjustment */}
                  <div className="glass-card p-4 rounded-xl space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase text-[#00d4ff] inline-flex items-center gap-1.5">
                        <span>Manual Balance Adjustment</span>
                        <InfoHint
                          label="Manual Balance Adjustment info"
                          text="Posts a double-entry ledger transaction between the selected treasury pool and the user's balance. Positive credits (+500) debit the chosen pool; negative debits (-200) refund back to that pool."
                        />
                      </span>
                      <span className="text-[0.65rem] font-mono text-gray-400">
                        {(() => {
                          const poolNames: Record<FinancePoolKey, string> = {
                            reserve: 'Reserve',
                            users: 'Users',
                            cashout: 'Cashout',
                            arena_held: 'Arena Held',
                            third_party: '3P Buffer',
                            surveys: 'Surveys',
                            booster: 'Booster',
                            perks: 'Perks',
                            arena: 'Arena',
                            referrals: 'Referrals',
                          };
                          const amt = Math.trunc(Number(adjustAmount) || 0);
                          const label = poolNames[adjustPool] ?? 'Reserve';
                          if (amt > 0) return `Flow: ${label} (-P${amt}) → Users (+P${amt})`;
                          if (amt < 0) return `Flow: Users (-P${Math.abs(amt)}) → ${label} (+P${Math.abs(amt)})`;
                          return `Pool: ${label} ↔ Users`;
                        })()}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <select
                        value={adjustPool}
                        onChange={(e) => setAdjustPool(e.target.value as FinancePoolKey)}
                        className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]"
                        title="Pool to debit (on +credit) or refund (on -debit)"
                      >
                        <option value="reserve">Pool: Reserve</option>
                        <option value="surveys">Pool: Surveys</option>
                        <option value="booster">Pool: Booster</option>
                        <option value="perks">Pool: Perks</option>
                        <option value="arena">Pool: Arena</option>
                        <option value="referrals">Pool: Referrals</option>
                        <option value="third_party">Pool: 3P Buffer</option>
                      </select>
                      <input
                        type="text"
                        inputMode="text"
                        value={adjustAmount}
                        onChange={(e) => setAdjustAmount(e.target.value)}
                        placeholder="+500 or -200"
                        className="w-32 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[#00d4ff]"
                      />
                      <input
                        value={adjustReason}
                        onChange={(e) => setAdjustReason(e.target.value)}
                        placeholder="Audit reason"
                        className="flex-grow bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-[#00d4ff]"
                      />
                      <button
                        onClick={applyLedgerAdjustment}
                        className="bg-[#00ff88] text-black px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase whitespace-nowrap shrink-0"
                      >
                        Post TX
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: FRAUD & INVESTIGATIONS */}
        {tab === 'fraud' && (
          <FraudInvestigationsPanel
            platformId={selectedPlatform}
            initialFocusUserId={fraudFocusUserId}
            onClearFocusUser={() => setFraudFocusUserId(null)}
            onOpenUser={(userId) => {
              setTab('users');
              inspectUser(userId);
            }}
            onNotify={onNotify}
          />
        )}

        {/* TAB 4: PAYOUT QUEUE */}
        {tab === 'payouts' && (
          <div className="glass-card-purple p-5 rounded-2xl space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-extrabold uppercase text-[#00d4ff] inline-flex items-center gap-1.5">
                <span>Payout Review Queue</span>
                <InfoHint
                  label="Payout Review Queue info"
                  text="Requests move funds from Users into Cashout escrow. Approve clears compliance review; Mark Paid settles escrow after sending external funds; Reject & Refund returns points to the user's balance."
                />
              </h3>
              <button
                onClick={() => dataService.getAdminPayouts(selectedPlatform).then(setPayouts)}
                className="glass-card p-2 rounded-lg text-gray-300"
              >
                <RefreshCw size={14} />
              </button>
            </div>
            {payouts.length === 0 ? (
              <p className="text-xs text-gray-500 py-8 text-center">No payout requests on {selectedPlatform}.</p>
            ) : (
              <div className="space-y-2">
                {payouts.map((p) => (
                  <div key={p.id} className="glass-card p-3.5 rounded-xl flex flex-wrap justify-between items-center gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-white uppercase">
                          {p.username} · {p.method} · <span className="font-mono tabular-nums">P{p.amount}</span>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[0.55rem] font-extrabold uppercase ${riskBadgeClass(p.risk_status)}`}
                        >
                          {formatRiskLabel(p.risk_status)} ({p.risk_score ?? 0})
                        </span>
                        {p.payout_hold && (
                          <span className="px-2 py-0.5 rounded border bg-red-500/15 border-red-500/30 text-red-300 text-[0.55rem] font-extrabold uppercase">
                            Risk Hold
                          </span>
                        )}
                        {p.user_id && ((p.risk_score ?? 0) > 0 || p.payout_hold || p.risk_status !== 'clear') && (
                          <button
                            type="button"
                            onClick={() => {
                              setFraudFocusUserId(p.user_id!);
                              setTab('fraud');
                            }}
                            className="px-2 py-0.5 rounded border bg-[#eb008b]/15 border-[#eb008b]/30 text-[#eb008b] text-[0.55rem] font-extrabold uppercase hover:bg-[#eb008b]/25"
                          >
                            Investigate →
                          </button>
                        )}
                      </div>
                      <span className="text-gray-400 block">
                        {p.destination_masked} · Status: <strong className="uppercase text-[#00d4ff]">{p.status}</strong>
                      </span>
                      {((p.risk_flags && p.risk_flags.length > 0) || p.review_note) && (
                        <span className="text-[0.65rem] text-amber-300 block">
                          {p.risk_flags && p.risk_flags.length > 0 ? `Flags: ${p.risk_flags.join(', ')}` : ''}
                          {p.risk_flags && p.risk_flags.length > 0 && p.review_note ? ' · ' : ''}
                          {p.review_note ? `Note: ${p.review_note}` : ''}
                        </span>
                      )}
                    </div>
                    {(p.status === 'pending' || p.status === 'approved') && (
                      <div className="flex gap-2">
                        {p.status === 'pending' && (
                          <button
                            onClick={() => handlePayoutDecision(p.id, 'approved')}
                            className="bg-[#00d4ff]/20 text-[#00d4ff] px-3 py-1.5 rounded-lg font-bold uppercase"
                          >
                            Approve
                          </button>
                        )}
                        <button
                          onClick={() => handlePayoutDecision(p.id, 'paid')}
                          className="bg-[#00ff88]/20 text-[#00ff88] px-3 py-1.5 rounded-lg font-bold uppercase"
                        >
                          Mark Paid
                        </button>
                        <button
                          onClick={() => handlePayoutDecision(p.id, 'rejected')}
                          className="bg-red-500/20 text-red-400 px-3 py-1.5 rounded-lg font-bold uppercase"
                        >
                          Reject & Refund
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: MODERATION */}
        {tab === 'moderation' && (
          <ModerationPanel
            selectedPlatform={selectedPlatform}
            platform={platforms.find((p) => p.id === selectedPlatform)}
            canManageModeration={staff.role === 'super_admin'}
            onRefreshPlatforms={loadWorkspace}
            onNotify={onNotify}
          />
        )}

        {/* TAB: TEMPORARY ALPHA FEEDBACK */}
        {tab === 'alpha_feedback' && (
          <AlphaFeedbackPanel
            selectedPlatform={selectedPlatform}
            canDelete={staff.role === 'super_admin'}
            onNotify={onNotify}
          />
        )}

        {/* TAB 5: GATEWAY & API KEYS */}
        {tab === 'gateway' && (
          <PlatformSecurityPanel
            selectedPlatform={selectedPlatform}
            platform={platforms.find((p) => p.id === selectedPlatform)}
            canManageSecurity={staff.role === 'super_admin'}
            envStatus={envStatus}
            onRefreshEnvStatus={refreshEnvStatus}
            onRefreshPlatforms={loadWorkspace}
            onNotify={onNotify}
          />
        )}

        {/* TAB 6: AUDIT LOGS */}
        {tab === 'audit' && (
          <div className="glass-card-purple p-5 rounded-2xl space-y-3">
            <h3 className="text-sm font-extrabold uppercase text-[#00d4ff] inline-flex items-center gap-1.5">
              <span>Immutable Staff Audit Trail</span>
              <InfoHint
                label="Immutable Staff Audit Trail info"
                text="Append-only security log recording every admin configuration save, treasury move, user risk verdict, payout decision, and moderation change."
              />
            </h3>
            <div className="space-y-2 max-h-[450px] overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log.id} className="glass-card p-3 rounded-xl text-xs flex justify-between gap-4">
                  <div>
                    <span className="font-extrabold text-[#eb008b] uppercase">{log.action}</span>
                    <span className="text-gray-400 ml-2">
                      [{log.platform_id || 'core'}] {log.target_type}: {log.target_id}
                    </span>
                    <pre className="text-[0.65rem] text-gray-500 mt-1 overflow-x-auto">{log.diff}</pre>
                  </div>
                  <span className="text-[0.6rem] text-gray-500 whitespace-nowrap">
                    {new Date(log.created_at).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Floating Unsaved Config Changes Overlay */}
      <FloatingSaveBar
        visible={hasUnsavedConfigChanges}
        subtitle={
          isGlobalScope
            ? 'Global Defaults (applies across all platforms unless overridden)'
            : `${configScope.toUpperCase()} Platform Overrides`
        }
        saveLabel={isGlobalScope ? 'Save Global Defaults' : `Save ${configScope.toUpperCase()} Overrides`}
        saving={savingConfig}
        onSave={handleSaveConfig}
        onCancel={handleCancelConfigChanges}
      />

      {/* Floating Unsaved User Overrides Overlay */}
      <FloatingSaveBar
        visible={hasUnsavedUserChanges}
        subtitle={
          selectedUserDetail
            ? `${selectedUserDetail.user.username} (${selectedPlatform.toUpperCase()} Overrides)`
            : undefined
        }
        saveLabel="Save User Overrides"
        saving={savingUserOverrides}
        onSave={handleSaveUserOverrides}
        onCancel={handleCancelUserOverrides}
      />
    </div>
  );
}
