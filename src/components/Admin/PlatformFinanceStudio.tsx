import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  BellOff,
  CheckCircle2,
  Coins,
  Download,
  Landmark,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Trash2,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  FinanceCategory,
  FinanceEntryType,
  FinancePoolKey,
  PlatformFinanceEntry,
  PlatformFinanceSummary,
  PoolThresholdStatus,
  TreasuryHealthStatus,
  TreasuryWarningBasis,
} from '../../types';
import FloatingSaveBar from '../FloatingSaveBar';
import InfoHint from './InfoHint';
import NumericInput from './NumericInput';

interface PlatformFinanceStudioProps {
  selectedPlatform: string;
  canManageTreasury: boolean;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
  onSummaryUpdated?: (summary: PlatformFinanceSummary) => void;
}

type StudioActionMode = 'deposit' | 'expense' | 'transfer' | 'settle_3p' | 'set_master';

const ALL_POOL_KEYS: FinancePoolKey[] = [
  'reserve',
  'users',
  'cashout',
  'arena_held',
  'third_party',
  'surveys',
  'booster',
  'perks',
  'arena',
  'referrals',
];

const CORE_POOL_KEYS: FinancePoolKey[] = ['reserve', 'users', 'cashout', 'arena_held'];
const FEATURE_POOL_KEYS: FinancePoolKey[] = ['third_party', 'surveys', 'booster', 'perks', 'arena', 'referrals'];

const ALLOCATABLE_POOL_KEYS: FinancePoolKey[] = [
  'reserve',
  'surveys',
  'booster',
  'perks',
  'arena',
  'referrals',
  'third_party',
];

const POOL_META: Record<
  FinancePoolKey,
  { label: string; tag: string; desc: string; accentClass: string; badgeClass: string }
> = {
  reserve: {
    label: 'Reserve',
    tag: 'Unallocated',
    desc: 'Platform cash not assigned to a specific feature pot.',
    accentClass: 'text-[#00ff88]',
    badgeClass: 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]',
  },
  users: {
    label: 'Users',
    tag: 'Wallets',
    desc: 'Total live spendable balances across platform user accounts.',
    accentClass: 'text-amber-300',
    badgeClass: 'bg-amber-500/10 border-amber-500/30 text-amber-300',
  },
  cashout: {
    label: 'Cashout',
    tag: 'Pending Queue',
    desc: 'Held user withdrawals awaiting review or bank settlement.',
    accentClass: 'text-[#00d4ff]',
    badgeClass: 'bg-[#00d4ff]/10 border-[#00d4ff]/30 text-[#00d4ff]',
  },
  arena_held: {
    label: 'Arena Held',
    tag: 'Match Escrow',
    desc: 'Held player wagers locked in active Arena matches until payout or refund.',
    accentClass: 'text-rose-300',
    badgeClass: 'bg-rose-500/10 border-rose-500/30 text-rose-300',
  },
  third_party: {
    label: '3P Buffer',
    tag: 'Receivable',
    desc: 'Fronts user 3P payouts until partner wire settles (can go negative).',
    accentClass: 'text-[#eb008b]',
    badgeClass: 'bg-[#eb008b]/10 border-[#eb008b]/30 text-[#eb008b]',
  },
  surveys: {
    label: 'Surveys',
    tag: 'Feature Pot',
    desc: 'Internal survey base completions & screen-out compensation.',
    accentClass: 'text-cyan-300',
    badgeClass: 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300',
  },
  booster: {
    label: 'Booster',
    tag: 'Surveys Only',
    desc: 'Survey cash % boosts (Internal & 3P). Never used for referrals.',
    accentClass: 'text-purple-300',
    badgeClass: 'bg-purple-500/10 border-purple-500/30 text-purple-300',
  },
  perks: {
    label: 'Perks',
    tag: 'Feature Pot',
    desc: 'Perks claims & Milestone Pass level rewards (perks & cash bonuses).',
    accentClass: 'text-emerald-300',
    badgeClass: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
  },
  arena: {
    label: 'Arena',
    tag: 'Feature Pot',
    desc: 'Challenge Arena payouts and prize pool liquidity.',
    accentClass: 'text-orange-300',
    badgeClass: 'bg-orange-500/10 border-orange-500/30 text-orange-300',
  },
  referrals: {
    label: 'Referrals',
    tag: 'Feature Pot',
    desc: 'Referral commission payouts earned from invited users.',
    accentClass: 'text-sky-300',
    badgeClass: 'bg-sky-500/10 border-sky-500/30 text-sky-300',
  },
};

const ENTRY_TYPE_LABELS: Record<FinanceEntryType, string> = {
  third_party_revenue: '3P Survey Credited',
  third_party_screenout: '3P Screen-Out',
  third_party_reversal: '3P Survey Reversed',
  third_party_settlement: '3P Wire Settlement',
  internal_survey_payout: 'Internal Survey Payout',
  internal_survey_screenout: 'Internal Screen-Out',
  promo_survey_payout: 'Catalog Survey Payout',
  perk_payout: 'Perk Reward',
  level_reward_payout: 'Milestone Level Reward',
  leaderboard_prize_payout: 'Leaderboard Podium Prize',
  drop_reward_payout: 'Mystery Drop Reward',
  friend_streak_payout: 'Friend Streak Bonus',
  friend_vault_payout: 'Friend Vault Bonus',
  community_survey_boost: 'Community Survey Boost Fee',
  referral_payout: 'Referral Commission',
  arena_entry_hold: 'Arena Entry Fee Held',
  arena_entry_refund: 'Arena Entry Fee Refunded',
  arena_escrow_release: 'Arena Escrow Released',
  arena_payout: 'Arena Guaranteed Prize Paid',
  arena_rake: 'Arena Fee → Reserve',
  payout_queued: 'Payout Queued (Held)',
  payout_refunded: 'Payout Rejected (Refunded)',
  cashout_settled: 'Cashout Settled (Bank Out)',
  treasury_deposit: 'Capital Deposit',
  treasury_ops_expense: 'Operational Withdrawal',
  treasury_master_set: 'Master Balance Override',
  pool_transfer: 'Pool Transfer',
  user_liability_adjust: 'User Manual Adjust',
};

const CATEGORY_LABELS: Record<FinanceCategory, string> = {
  cpx_survey: 'CPX Survey',
  third_party_settlement: '3P Settlement',
  internal_survey: 'Internal Survey',
  catalog_survey: 'Catalog Survey',
  perk: 'Perk',
  level_reward: 'Level Reward',
  referral: 'Referral',
  arena: 'Challenge Arena',
  payout: 'User Payout',
  pool_transfer: 'Pool Transfer',
  capital_deposit: 'Capital Deposit',
  r_and_d: 'R&D',
  wages: 'Wages & Payroll',
  infrastructure: 'Hosting & Infra',
  marketing: 'Marketing',
  reconciliation: 'Bank Reconciliation',
  other: 'Other Operations',
};

const OPS_CATEGORIES: Array<{ value: FinanceCategory; label: string }> = [
  { value: 'capital_deposit', label: 'Capital Deposit' },
  { value: 'r_and_d', label: 'R&D' },
  { value: 'wages', label: 'Wages & Payroll' },
  { value: 'infrastructure', label: 'Hosting & Infra' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'reconciliation', label: 'Bank Reconciliation' },
  { value: 'other', label: 'Other Operations' },
];

function formatPoints(amountP: number, symbol = 'P', showSign = false): string {
  const rounded = Math.trunc(amountP);
  const absFormatted = Math.abs(rounded).toLocaleString();
  if (rounded < 0) return `-${symbol}${absFormatted}`;
  if (showSign && rounded > 0) return `+${symbol}${absFormatted}`;
  return `${symbol}${absFormatted}`;
}

function formatFiatRef(amountP: number, showSign = false, pPerGbp = 100): string {
  const rate = Number.isFinite(pPerGbp) && pPerGbp > 0 ? pPerGbp : 100;
  const gbp = Math.abs(amountP) / rate;
  const formatted = gbp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (amountP < 0) return `(-£${formatted})`;
  if (showSign && amountP > 0) return `(+£${formatted})`;
  return `(£${formatted})`;
}

function formatPoolDeltaEntries(
  poolDeltas: Partial<Record<FinancePoolKey, number>> | undefined
): Array<{ pool: FinancePoolKey; delta: number }> {
  if (!poolDeltas) return [];
  const list: Array<{ pool: FinancePoolKey; delta: number }> = [];
  for (const key of ALL_POOL_KEYS) {
    const val = poolDeltas[key];
    if (typeof val === 'number' && val !== 0) {
      list.push({ pool: key, delta: val });
    }
  }
  return list;
}

function statusMeta(status: TreasuryHealthStatus): {
  label: string;
  headline: string;
  boxClass: string;
  badgeClass: string;
} {
  switch (status) {
    case 'empty':
      return {
        label: 'Empty / Depleted',
        headline: 'Treasury balance has hit zero or is overdrawn against user obligations.',
        boxClass: 'bg-red-500/12 border-red-500/45 text-red-100',
        badgeClass: 'bg-red-500/20 border-red-500/45 text-red-200',
      };
    case 'low':
      return {
        label: 'Low Balance Alert',
        headline: 'Treasury reserve is at or below the critical Low Balance threshold.',
        boxClass: 'bg-orange-500/12 border-orange-500/45 text-orange-100',
        badgeClass: 'bg-orange-500/20 border-orange-500/45 text-orange-200',
      };
    case 'getting_low':
      return {
        label: 'Getting Low',
        headline: 'Treasury reserve has entered the Getting Low warning zone.',
        boxClass: 'bg-amber-500/12 border-amber-500/45 text-amber-100',
        badgeClass: 'bg-amber-500/20 border-amber-500/45 text-amber-200',
      };
    default:
      return {
        label: 'Healthy Reserve',
        headline: 'Platform reserve covers all user liabilities and active warning thresholds.',
        boxClass: 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100',
        badgeClass: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200',
      };
  }
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default function PlatformFinanceStudio({
  selectedPlatform,
  canManageTreasury,
  onNotify,
  onSummaryUpdated,
}: PlatformFinanceStudioProps) {
  const [summary, setSummary] = useState<PlatformFinanceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterEntryType, setFilterEntryType] = useState<string>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterPool, setFilterPool] = useState<string>('all');

  // Master balance & pool operations workspace state
  const [adjustAction, setAdjustAction] = useState<StudioActionMode>('deposit');
  const [amountRaw, setAmountRaw] = useState<string>('');
  const [targetPool, setTargetPool] = useState<FinancePoolKey>('reserve');
  const [fromPool, setFromPool] = useState<FinancePoolKey>('reserve');
  const [toPool, setToPool] = useState<FinancePoolKey>('surveys');
  const [overflowPool, setOverflowPool] = useState<FinancePoolKey>('reserve');
  const [opsCategory, setOpsCategory] = useState<FinanceCategory>('capital_deposit');
  const [reason, setReason] = useState<string>('');
  const [submittingAdjust, setSubmittingAdjust] = useState(false);

  // Threshold rules draft state
  const [warningTab, setWarningTab] = useState<'master' | 'pools'>('master');
  const [savedThresholds, setSavedThresholds] = useState<{
    gettingLowThresholdP: number;
    lowThresholdP: number;
    warningBasis: TreasuryWarningBasis;
  } | null>(null);
  const [draftGettingLowP, setDraftGettingLowP] = useState<string>('0');
  const [draftLowP, setDraftLowP] = useState<string>('0');
  const [draftBasis, setDraftBasis] = useState<TreasuryWarningBasis>('available_balance');
  const [savingThresholds, setSavingThresholds] = useState(false);

  // Per-pot threshold CRUD state (pots default to no warnings)
  const [newPoolKey, setNewPoolKey] = useState<FinancePoolKey>('surveys');
  const [newPoolGettingLowRaw, setNewPoolGettingLowRaw] = useState<string>('');
  const [newPoolLowRaw, setNewPoolLowRaw] = useState<string>('');
  const [potEdits, setPotEdits] = useState<
    Partial<Record<FinancePoolKey, { gettingLow: string; low: string }>>
  >({});
  const [busyPool, setBusyPool] = useState<FinancePoolKey | null>(null);

  // Point valuation (P per £ / € / $) draft state
  const [draftPPerGbp, setDraftPPerGbp] = useState<string>('100');
  const [draftPPerEur, setDraftPPerEur] = useState<string>('100');
  const [draftPPerUsd, setDraftPPerUsd] = useState<string>('100');
  const [savingRates, setSavingRates] = useState(false);

  const syncThresholdDrafts = (data: PlatformFinanceSummary) => {
    setSavedThresholds({
      gettingLowThresholdP: data.gettingLowThresholdP,
      lowThresholdP: data.lowThresholdP,
      warningBasis: data.warningBasis,
    });
    setDraftGettingLowP(String(data.gettingLowThresholdP));
    setDraftLowP(String(data.lowThresholdP));
    setDraftBasis(data.warningBasis);
    setDraftPPerGbp(String(data.pPerGbp ?? 100));
    setDraftPPerEur(String(data.pPerEur ?? 100));
    setDraftPPerUsd(String(data.pPerUsd ?? 100));

    const nextEdits: Partial<Record<FinancePoolKey, { gettingLow: string; low: string }>> = {};
    for (const key of ALL_POOL_KEYS) {
      const st = data.poolThresholds?.[key];
      if (st && (st.enabled || st.gettingLowThresholdP !== 0 || st.lowThresholdP !== 0)) {
        nextEdits[key] = {
          gettingLow: String(st.gettingLowThresholdP),
          low: String(st.lowThresholdP),
        };
      }
    }
    setPotEdits(nextEdits);
  };

  const handleSaveRates = async () => {
    if (!canManageTreasury || !summary) return;
    const gbp = Number(draftPPerGbp);
    const eur = Number(draftPPerEur);
    const usd = Number(draftPPerUsd);
    const isValidRate = (v: number) => Number.isFinite(v) && v >= 0.01 && v <= 1_000_000;
    if (!isValidRate(gbp) || !isValidRate(eur) || !isValidRate(usd)) {
      onNotify('Each currency rate (P per £, €, $) must be between 0.01 and 1,000,000.', 'error');
      return;
    }
    setSavingRates(true);
    try {
      const updated = await dataService.updateAdminFinanceRates(selectedPlatform, {
        pPerGbp: gbp,
        pPerEur: eur,
        pPerUsd: usd,
      });
      setSummary(updated);
      syncThresholdDrafts(updated);
      onSummaryUpdated?.(updated);
      onNotify('Point valuation rates (£, €, $) saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save valuation rates.', 'error');
    } finally {
      setSavingRates(false);
    }
  };

  const handleRevertRates = () => {
    if (!summary) return;
    setDraftPPerGbp(String(summary.pPerGbp ?? 100));
    setDraftPPerEur(String(summary.pPerEur ?? 100));
    setDraftPPerUsd(String(summary.pPerUsd ?? 100));
  };

  const loadFinance = async (overrideFilters?: { entryType?: string; category?: string; pool?: string }) => {
    setLoading(true);
    try {
      const data = await dataService.getAdminFinance(selectedPlatform, {
        entryType: overrideFilters?.entryType ?? filterEntryType,
        category: overrideFilters?.category ?? filterCategory,
        pool: overrideFilters?.pool ?? filterPool,
        limit: 100,
      });
      setSummary(data);
      syncThresholdDrafts(data);
      onSummaryUpdated?.(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load finance records.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFinance();
  }, [selectedPlatform, filterEntryType, filterCategory, filterPool]);

  const parsedNumericInput = Number(amountRaw);
  const computedInputP =
    amountRaw.trim() !== '' && Number.isFinite(parsedNumericInput)
      ? Math.round(parsedNumericInput)
      : 0;

  const effectiveMasterDeltaP =
    adjustAction === 'set_master'
      ? computedInputP - (summary?.masterBalanceP ?? 0)
      : adjustAction === 'expense'
        ? -Math.abs(computedInputP)
        : adjustAction === 'transfer'
          ? 0
          : Math.abs(computedInputP);

  const projectedMasterP = (summary?.masterBalanceP ?? 0) + effectiveMasterDeltaP;
  const projectedAvailableP = projectedMasterP - (summary?.totalUserLiabilityP ?? 0);

  // 3P settlement repayment projection
  const current3pPoolP = summary?.pools.third_party ?? 0;
  const current3pDebtP = current3pPoolP < 0 ? Math.abs(current3pPoolP) : 0;
  const projected3pRepayP = Math.min(Math.max(0, computedInputP), current3pDebtP);
  const projected3pRemainderP = Math.max(0, computedInputP) - projected3pRepayP;

  const handleActionModeChange = (nextMode: StudioActionMode) => {
    setAdjustAction(nextMode);
    if (nextMode === 'deposit') {
      setOpsCategory('capital_deposit');
    } else if (nextMode === 'expense') {
      setOpsCategory('r_and_d');
    } else if (nextMode === 'set_master') {
      setOpsCategory('reconciliation');
    }
  };

  const handleAdjustSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!summary || !canManageTreasury) return;

    if (amountRaw.trim() === '' || !Number.isFinite(parsedNumericInput)) {
      onNotify('Enter a valid amount.', 'error');
      return;
    }

    if (adjustAction !== 'set_master' && Math.abs(computedInputP) <= 0) {
      onNotify('Amount must be greater than zero.', 'error');
      return;
    }

    if (adjustAction === 'set_master' && computedInputP < 0) {
      onNotify('Master balance cannot be set below P0.', 'error');
      return;
    }

    if (adjustAction === 'transfer' && fromPool === toPool) {
      onNotify('Select different source and destination pools.', 'error');
      return;
    }

    if (reason.trim().length < 3) {
      onNotify('Enter an audit note (at least 3 characters).', 'error');
      return;
    }

    setSubmittingAdjust(true);
    try {
      let updated: PlatformFinanceSummary;
      if (adjustAction === 'transfer') {
        updated = await dataService.transferAdminFinancePool(selectedPlatform, {
          fromPool,
          toPool,
          amountP: Math.abs(computedInputP),
          reason: reason.trim(),
        });
        onNotify(
          `Moved ${formatPoints(Math.abs(computedInputP), summary.currencySymbol)} from ${POOL_META[fromPool].label} to ${POOL_META[toPool].label}.`,
          'success'
        );
      } else if (adjustAction === 'settle_3p') {
        updated = await dataService.settleAdminThirdPartyFinance(selectedPlatform, {
          amountP: Math.abs(computedInputP),
          overflowPool,
          reason: reason.trim(),
        });
        onNotify('3P payout wire recorded and settled.', 'success');
      } else {
        updated = await dataService.adjustAdminFinance(selectedPlatform, {
          mode: adjustAction === 'set_master' ? 'set_master' : 'delta',
          amountP: adjustAction === 'set_master' ? computedInputP : effectiveMasterDeltaP,
          pool: adjustAction === 'set_master' ? 'reserve' : targetPool,
          category: opsCategory,
          reason: reason.trim(),
        });
        onNotify('Master balance updated and recorded in financial ledger.', 'success');
      }

      setSummary(updated);
      setAmountRaw('');
      setReason('');
      onSummaryUpdated?.(updated);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to process finance operation.', 'error');
    } finally {
      setSubmittingAdjust(false);
    }
  };

  const parsedGettingLow = Math.trunc(Number(draftGettingLowP));
  const parsedLow = Math.trunc(Number(draftLowP));
  const thresholdsValid =
    Number.isFinite(parsedGettingLow) &&
    Number.isFinite(parsedLow) &&
    parsedLow >= 0 &&
    parsedGettingLow >= parsedLow &&
    parsedGettingLow <= 100_000_000;

  const hasUnsavedThresholds =
    Boolean(savedThresholds) &&
    (parsedGettingLow !== savedThresholds!.gettingLowThresholdP ||
      parsedLow !== savedThresholds!.lowThresholdP ||
      draftBasis !== savedThresholds!.warningBasis);

  const handleSaveThresholds = async () => {
    if (!thresholdsValid || !canManageTreasury) {
      onNotify('Getting Low threshold must be greater than or equal to Low threshold (>= 0).', 'error');
      return;
    }
    setSavingThresholds(true);
    try {
      const updated = await dataService.updateAdminFinanceThresholds(selectedPlatform, {
        gettingLowThresholdP: parsedGettingLow,
        lowThresholdP: parsedLow,
        warningBasis: draftBasis,
      });
      setSummary(updated);
      syncThresholdDrafts(updated);
      onSummaryUpdated?.(updated);
      onNotify('Master warning thresholds saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save thresholds.', 'error');
    } finally {
      setSavingThresholds(false);
    }
  };

  const handleCancelThresholds = () => {
    if (!savedThresholds) return;
    setDraftGettingLowP(String(savedThresholds.gettingLowThresholdP));
    setDraftLowP(String(savedThresholds.lowThresholdP));
    setDraftBasis(savedThresholds.warningBasis);
  };

  const handleResetMasterToZero = async () => {
    if (!canManageTreasury) return;
    setSavingThresholds(true);
    try {
      const updated = await dataService.updateAdminFinanceThresholds(selectedPlatform, {
        gettingLowThresholdP: 0,
        lowThresholdP: 0,
        warningBasis: draftBasis,
      });
      setSummary(updated);
      syncThresholdDrafts(updated);
      onSummaryUpdated?.(updated);
      onNotify('Master warning thresholds reset to P0.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset thresholds.', 'error');
    } finally {
      setSavingThresholds(false);
    }
  };

  const handleAddOrSetPotWarning = async (e: FormEvent) => {
    e.preventDefault();
    if (!summary || !canManageTreasury) return;

    const rawGetLow = newPoolGettingLowRaw.trim();
    const rawLow = newPoolLowRaw.trim();
    if (rawGetLow === '' && rawLow === '') {
      onNotify('Enter Getting Low and/or Low threshold amounts for this pot.', 'error');
      return;
    }

    const numGetLow = rawGetLow === '' ? Number(rawLow) : Number(rawGetLow);
    const numLow = rawLow === '' ? 0 : Number(rawLow);
    if (!Number.isFinite(numGetLow) || !Number.isFinite(numLow)) {
      onNotify('Enter valid numeric thresholds.', 'error');
      return;
    }

    const gettingLowP = Math.round(numGetLow);
    const lowP = Math.round(numLow);
    const minAllowed = newPoolKey === 'third_party' ? -100_000_000 : 0;

    if (lowP < minAllowed || gettingLowP < lowP || gettingLowP > 100_000_000) {
      onNotify(
        `Getting Low must be >= Low (${newPoolKey === 'third_party' ? 'negative floor allowed for 3P' : 'both >= 0'}).`,
        'error'
      );
      return;
    }

    setBusyPool(newPoolKey);
    try {
      const updated = await dataService.upsertAdminPoolThreshold(selectedPlatform, newPoolKey, {
        enabled: true,
        gettingLowThresholdP: gettingLowP,
        lowThresholdP: lowP,
      });
      setSummary(updated);
      syncThresholdDrafts(updated);
      setNewPoolGettingLowRaw('');
      setNewPoolLowRaw('');
      onSummaryUpdated?.(updated);
      onNotify(`Saved balance warning rule for ${POOL_META[newPoolKey].label} pot.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save pot warning rule.', 'error');
    } finally {
      setBusyPool(null);
    }
  };

  const handleSaveExistingPotRule = async (poolKey: FinancePoolKey) => {
    if (!summary || !canManageTreasury) return;
    const edit = potEdits[poolKey];
    const current = summary.poolThresholds?.[poolKey];
    if (!edit || !current) return;

    const gettingLowP = Math.trunc(Number(edit.gettingLow));
    const lowP = Math.trunc(Number(edit.low));
    const minAllowed = poolKey === 'third_party' ? -100_000_000 : 0;

    if (!Number.isFinite(gettingLowP) || !Number.isFinite(lowP) || lowP < minAllowed || gettingLowP < lowP) {
      onNotify(
        `Invalid thresholds for ${POOL_META[poolKey].label}: Getting Low must be >= Low.`,
        'error'
      );
      return;
    }

    setBusyPool(poolKey);
    try {
      const updated = await dataService.upsertAdminPoolThreshold(selectedPlatform, poolKey, {
        enabled: current.enabled,
        gettingLowThresholdP: gettingLowP,
        lowThresholdP: lowP,
      });
      setSummary(updated);
      syncThresholdDrafts(updated);
      onSummaryUpdated?.(updated);
      onNotify(`Updated ${POOL_META[poolKey].label} warning thresholds.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update pot threshold.', 'error');
    } finally {
      setBusyPool(null);
    }
  };

  const handleTogglePotRule = async (poolKey: FinancePoolKey) => {
    if (!summary || !canManageTreasury) return;
    const current = summary.poolThresholds?.[poolKey];
    if (!current) return;

    setBusyPool(poolKey);
    try {
      const updated = await dataService.upsertAdminPoolThreshold(selectedPlatform, poolKey, {
        enabled: !current.enabled,
        gettingLowThresholdP: current.gettingLowThresholdP,
        lowThresholdP: current.lowThresholdP,
      });
      setSummary(updated);
      syncThresholdDrafts(updated);
      onSummaryUpdated?.(updated);
      onNotify(
        `${POOL_META[poolKey].label} warning ${!current.enabled ? 'enabled' : 'paused'}.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle pot warning.', 'error');
    } finally {
      setBusyPool(null);
    }
  };

  const handleDeletePotRule = async (poolKey: FinancePoolKey) => {
    if (!canManageTreasury) return;
    setBusyPool(poolKey);
    try {
      const updated = await dataService.deleteAdminPoolThreshold(selectedPlatform, poolKey);
      setSummary(updated);
      syncThresholdDrafts(updated);
      onSummaryUpdated?.(updated);
      onNotify(`Removed warning rule for ${POOL_META[poolKey].label} (now no warning).`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove pot warning.', 'error');
    } finally {
      setBusyPool(null);
    }
  };

  const handleExportCsv = () => {
    if (!summary || summary.recentEntries.length === 0) {
      onNotify('No financial ledger rows to export.', 'info');
      return;
    }
    const headers = [
      'Timestamp',
      'Entry Type',
      'Category',
      'Master Balance Delta (P)',
      'Users Delta (P)',
      'Pool Movements',
      '3P Platform Earned (P)',
      'Master Balance After (P)',
      'User',
      'Staff',
      'Reference',
      'Note',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...summary.recentEntries.map((row: PlatformFinanceEntry) => {
        const poolSummary = formatPoolDeltaEntries(row.poolDeltas)
          .map((d) => `${POOL_META[d.pool].label} ${formatPoints(d.delta, summary.currencySymbol, true)}`)
          .join(' | ');
        return [
          row.createdAt,
          ENTRY_TYPE_LABELS[row.entryType] ?? row.entryType,
          CATEGORY_LABELS[row.category] ?? row.category,
          row.masterDeltaP,
          row.userDeltaP,
          poolSummary,
          row.entryType === 'arena_rake' ? 0 : row.platformEarnedP,
          row.masterBalanceAfterP,
          row.username ?? '',
          row.staffName ?? '',
          row.referenceId ?? '',
          row.note,
        ]
          .map(escapeCsvCell)
          .join(',');
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedPlatform}_financial_ledger_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !summary) {
    return (
      <div className="glass-card-purple p-6 rounded-2xl space-y-4 animate-pulse">
        <div className="h-16 rounded-xl bg-white/5" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="h-24 rounded-xl bg-white/5" />
          <div className="h-24 rounded-xl bg-white/5" />
          <div className="h-24 rounded-xl bg-white/5" />
          <div className="h-24 rounded-xl bg-white/5" />
        </div>
        <div className="h-64 rounded-xl bg-white/5" />
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="glass-card-purple p-8 rounded-2xl text-center space-y-3">
        <p className="text-sm font-bold text-gray-300">Unable to load treasury data for {selectedPlatform.toUpperCase()}.</p>
        <button
          type="button"
          onClick={() => loadFinance()}
          className="px-4 py-2 rounded-xl bg-[#00d4ff] text-black text-xs font-extrabold uppercase"
        >
          Retry
        </button>
      </div>
    );
  }

  const sym = summary.currencySymbol || 'P';
  const gbpRate = summary.pPerGbp > 0 ? summary.pPerGbp : 100;
  const meta = statusMeta(summary.healthStatus);
  const basisLabel = summary.warningBasis === 'master_balance' ? 'Master Balance' : 'Available Unencumbered Reserve';

  const configuredPotRules = ALL_POOL_KEYS.map((key) => summary.poolThresholds?.[key]).filter(
    (rule): rule is NonNullable<typeof rule> =>
      Boolean(rule && (rule.enabled || rule.gettingLowThresholdP !== 0 || rule.lowThresholdP !== 0))
  );
  const triggeredPotAlerts = configuredPotRules.filter(
    (rule) => rule.enabled && rule.status !== 'healthy' && rule.status !== 'off'
  );

  const potStatusMeta = (status: PoolThresholdStatus): { label: string; badgeClass: string } => {
    switch (status) {
      case 'empty':
        return { label: 'Empty', badgeClass: 'bg-red-500/20 border-red-500/45 text-red-200' };
      case 'low':
        return { label: 'Low', badgeClass: 'bg-orange-500/20 border-orange-500/45 text-orange-200' };
      case 'getting_low':
        return { label: 'Getting Low', badgeClass: 'bg-amber-500/20 border-amber-500/45 text-amber-200' };
      case 'healthy':
        return { label: 'Healthy', badgeClass: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200' };
      default:
        return { label: 'Paused', badgeClass: 'bg-white/10 border-white/15 text-gray-300' };
    }
  };

  return (
    <div className="space-y-6">
      {/* Live Balance Warning Banner */}
      <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4 ${meta.boxClass}`}>
        <div className="flex items-start gap-3 min-w-0">
          <div className="p-2 rounded-xl bg-black/30 shrink-0 mt-0.5">
            {summary.healthStatus === 'healthy' && triggeredPotAlerts.length === 0 ? (
              <CheckCircle2 size={18} className="text-emerald-300" />
            ) : summary.healthStatus === 'empty' || triggeredPotAlerts.some((a) => a.status === 'empty') ? (
              <ShieldAlert size={18} className="text-red-300" />
            ) : (
              <AlertTriangle size={18} className="text-amber-300" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold uppercase tracking-wider">
              <span className={`px-2 py-0.5 rounded border text-[0.65rem] ${meta.badgeClass}`}>{meta.label}</span>
              <span className="inline-flex items-center gap-1">
                Monitoring: {basisLabel}
                <InfoHint
                  label="Treasury Warning Monitor"
                  text="Evaluates your chosen balance basis against Getting Low and Low thresholds, and highlights any individual pot alerts below."
                />
              </span>
            </div>
            <p className="text-xs text-gray-200 mt-1">{meta.headline}</p>
            <p className="text-[0.7rem] font-mono tabular-nums text-gray-300 mt-1">
              Current {basisLabel}: <strong>{formatPoints(summary.monitoredBalanceP, sym)}</strong> · Getting Low &le;{' '}
              {formatPoints(summary.gettingLowThresholdP, sym)} · Low &le; {formatPoints(summary.lowThresholdP, sym)}
            </p>
            {triggeredPotAlerts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                <span className="text-[0.65rem] font-bold uppercase text-amber-200 mr-1">Triggered Pot Alerts:</span>
                {triggeredPotAlerts.map((alert) => {
                  const st = potStatusMeta(alert.status);
                  return (
                    <button
                      key={alert.pool}
                      type="button"
                      onClick={() => setFilterPool(alert.pool)}
                      className={`px-2 py-0.5 rounded border text-[0.65rem] font-mono font-bold whitespace-nowrap ${st.badgeClass}`}
                    >
                      {POOL_META[alert.pool].label}: {st.label} ({formatPoints(alert.balanceP, sym)})
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => loadFinance()}
          className="px-3 py-2 rounded-xl bg-black/35 hover:bg-black/55 border border-white/15 text-xs font-bold uppercase text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {/* Primary Balance Sheet */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-4 flex flex-col justify-between gap-2">
          <span className="text-[0.65rem] font-bold uppercase tracking-wider text-gray-400 inline-flex items-center gap-1">
            Master Balance
            <InfoHint
              label="Master Balance"
              text="Total P across all 10 treasury pots combined. Equal to Gross Platform Liquidity before subtracting user wallet and escrow obligations."
            />
          </span>
          <div>
            <div className="text-2xl font-extrabold font-mono tabular-nums text-[#00d4ff] flex items-baseline flex-wrap gap-2">
              <span>{formatPoints(summary.masterBalanceP, sym)}</span>
              <span className="text-xs text-gray-400 font-normal italic font-sans">{formatFiatRef(summary.masterBalanceP, false, gbpRate)}</span>
            </div>
          </div>
          <p className="text-[0.65rem] text-gray-400">
            Sum of all 10 pools. Increases on deposits or 3P settlements; decreases on payouts or ops spend.
          </p>
        </div>

        <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-4 flex flex-col justify-between gap-2">
          <span className="text-[0.65rem] font-bold uppercase tracking-wider text-gray-400 inline-flex items-center gap-1">
            User Obligations (Wallets &amp; Escrow)
            <InfoHint
              label="User Obligations"
              text="Every P currently owed to members: spendable wallets + pending cashouts awaiting payout + Arena entry fees locked in active matches."
            />
          </span>
          <div>
            <div className="text-2xl font-extrabold font-mono tabular-nums text-amber-300 flex items-baseline flex-wrap gap-2">
              <span>{formatPoints(summary.totalUserLiabilityP, sym)}</span>
              <span className="text-xs text-gray-400 font-normal italic font-sans">{formatFiatRef(summary.totalUserLiabilityP, false, gbpRate)}</span>
            </div>
          </div>
          <p className="text-[0.65rem] font-mono tabular-nums text-gray-400">
            Users: {formatPoints(summary.pools.users, sym)} <em className="text-[0.6rem] text-gray-400 not-italic">({formatFiatRef(summary.pools.users, false, gbpRate)})</em> · Payout Queue: {formatPoints(summary.pools.cashout, sym)} · Arena Held: {formatPoints(summary.pools.arena_held, sym)}
          </p>
        </div>

        <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-4 flex flex-col justify-between gap-2">
          <span className="text-[0.65rem] font-bold uppercase tracking-wider text-gray-400 inline-flex items-center gap-1">
            Available Reserve (Net Platform)
            <InfoHint
              label="Available Reserve"
              text="Master Balance minus User Obligations — the net surplus funds truly free to back promotions, ops withdrawals, or feature pots."
            />
          </span>
          <div>
            <div
              className={`text-2xl font-extrabold font-mono tabular-nums flex items-baseline flex-wrap gap-2 ${
                summary.availableBalanceP <= 0
                  ? 'text-red-400'
                  : summary.availableBalanceP <= summary.lowThresholdP
                    ? 'text-orange-300'
                    : summary.availableBalanceP <= summary.gettingLowThresholdP
                      ? 'text-amber-300'
                      : 'text-[#00ff88]'
              }`}
            >
              <span>{formatPoints(summary.availableBalanceP, sym)}</span>
              <span className="text-xs text-gray-400 font-normal italic font-sans">{formatFiatRef(summary.availableBalanceP, false, gbpRate)}</span>
            </div>
          </div>
          <p className="text-[0.65rem] font-mono tabular-nums text-gray-400">
            Unallocated Reserve Pot: <strong className="text-white">{formatPoints(summary.pools.reserve, sym)}</strong> <span className="text-gray-400 italic">({formatFiatRef(summary.pools.reserve, false, gbpRate)})</span>
          </p>
        </div>

        <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-4 flex flex-col justify-between gap-2">
          <span className="text-[0.65rem] font-bold uppercase tracking-wider text-gray-400 inline-flex items-center gap-1">
            3P Receivable &amp; Margin
            <InfoHint
              label="3P Receivable & Buffer"
              text="Partner survey revenue owed before bank wire settlement. User shares are fronted from 3P Buffer (negative = fronted IOUs awaiting settlement)."
            />
          </span>
          <div>
            <div className="text-2xl font-extrabold font-mono tabular-nums text-[#eb008b] flex items-baseline flex-wrap gap-2">
              <span>{formatPoints(summary.pending3pReceivableP, sym)}</span>
              <span className="text-xs text-gray-400 font-normal italic font-sans">{formatFiatRef(summary.pending3pReceivableP, false, gbpRate)}</span>
            </div>
            <div className="text-xs font-mono tabular-nums text-gray-300 mt-0.5">
              Pending 3P Receivable
            </div>
          </div>
          <p className="text-[0.65rem] font-mono tabular-nums text-gray-400">
            3P Buffer:{' '}
            <strong className={summary.pools.third_party < 0 ? 'text-red-300' : 'text-white'}>
              {formatPoints(summary.pools.third_party, sym)}
            </strong>{' '}
            <span className="text-gray-400 italic">({formatFiatRef(summary.pools.third_party, false, gbpRate)})</span>{' '}
            · Margin Earned: {formatPoints(summary.totals.thirdPartyPlatformEarnedP, sym)} <span className="text-gray-400 italic">({formatFiatRef(summary.totals.thirdPartyPlatformEarnedP, false, gbpRate)})</span>
          </p>
        </div>
      </div>

      {/* 10 Finance Pools Grid (Symmetric 4 Core & Escrow + 6 Feature & Partner) */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div>
            <h3 className="text-sm font-extrabold uppercase text-white">Treasury Finance Pools (10 Pots)</h3>
            <p className="text-[0.65rem] text-gray-400">
              Funds move atomically between pools without duplication. Click any pool card to filter the ledger below.
            </p>
          </div>
          {filterPool !== 'all' && (
            <button
              type="button"
              onClick={() => setFilterPool('all')}
              className="px-2.5 py-1 rounded-lg bg-[#00d4ff]/15 border border-[#00d4ff]/40 text-[#00d4ff] text-[0.65rem] font-bold uppercase whitespace-nowrap shrink-0"
            >
              Showing: {POOL_META[filterPool as FinancePoolKey]?.label ?? filterPool} (Clear)
            </button>
          )}
        </div>

        {(() => {
          const renderPoolCard = (poolKey: FinancePoolKey) => {
            const pMeta = POOL_META[poolKey];
            const balanceP = summary.pools[poolKey] ?? 0;
            const potRule = summary.poolThresholds?.[poolKey];
            const potHasAlert = Boolean(potRule?.enabled && potRule.status !== 'healthy' && potRule.status !== 'off');
            const isSelected = filterPool === poolKey;
            const isNegative = balanceP < 0;
            const isThirdPartyBorrowed = poolKey === 'third_party' && isNegative;

            return (
              <button
                key={poolKey}
                type="button"
                onClick={() => setFilterPool((prev) => (prev === poolKey ? 'all' : poolKey))}
                className={`text-left rounded-xl border p-3.5 transition-colors flex flex-col justify-between gap-2 ${
                  isSelected
                    ? 'bg-[#00d4ff]/10 border-[#00d4ff]/60'
                    : potRule?.status === 'empty' || isNegative
                      ? 'bg-red-500/[0.06] border-red-500/35 hover:border-red-400/60'
                      : potRule?.status === 'low'
                        ? 'bg-orange-500/[0.06] border-orange-500/40 hover:border-orange-400/60'
                        : potRule?.status === 'getting_low'
                          ? 'bg-amber-500/[0.06] border-amber-500/40 hover:border-amber-400/60'
                          : 'bg-black/40 border-white/10 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-extrabold uppercase text-white truncate">{pMeta.label}</span>
                    <span className={`px-1.5 py-0.5 rounded border text-[0.58rem] font-bold uppercase ${pMeta.badgeClass}`}>
                      {pMeta.tag}
                    </span>
                  </div>
                  {potHasAlert && potRule ? (
                    <span className={`px-1.5 py-0.5 rounded border text-[0.58rem] font-bold uppercase whitespace-nowrap ${potStatusMeta(potRule.status).badgeClass}`}>
                      {potStatusMeta(potRule.status).label}
                    </span>
                  ) : isThirdPartyBorrowed ? (
                    <span className="px-1.5 py-0.5 rounded bg-red-500/20 border border-red-500/40 text-red-200 text-[0.58rem] font-bold uppercase whitespace-nowrap">
                      Borrowed
                    </span>
                  ) : isNegative ? (
                    <span className="px-1.5 py-0.5 rounded bg-red-500/20 border border-red-500/40 text-red-200 text-[0.58rem] font-bold uppercase whitespace-nowrap">
                      Deficit
                    </span>
                  ) : potRule?.enabled ? (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[0.58rem] font-bold uppercase whitespace-nowrap">
                      Alert Armed
                    </span>
                  ) : null}
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`text-lg font-extrabold font-mono tabular-nums flex items-baseline flex-wrap gap-1.5 ${
                      isNegative ? 'text-red-300' : pMeta.accentClass
                    }`}
                  >
                    <span>{formatPoints(balanceP, sym)}</span>
                    <span className="text-[0.65rem] text-gray-400 font-normal italic font-sans">{formatFiatRef(balanceP, false, gbpRate)}</span>
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <p className="text-[0.65rem] text-gray-400 leading-snug">{pMeta.desc}</p>
                  {potRule?.enabled && (
                    <span className="text-[0.6rem] font-mono tabular-nums text-gray-400 whitespace-nowrap shrink-0">
                      Warn &le; {formatPoints(potRule.gettingLowThresholdP, sym)}
                    </span>
                  )}
                </div>
              </button>
            );
          };

          return (
            <div className="space-y-4">
              <div className="space-y-2">
                <span className="text-[0.62rem] font-bold uppercase tracking-wider text-gray-400 inline-flex items-center gap-1">
                  Core &amp; Live Obligations (4 Pots)
                  <InfoHint
                    label="Core & Live Obligation Pots"
                    text="Reserve = unallocated cash. Users, Cashout, and Arena Held fluctuate automatically as users earn, request payouts, or enter Arena matches."
                  />
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {CORE_POOL_KEYS.map(renderPoolCard)}
                </div>
              </div>

              <div className="space-y-2">
                <span className="text-[0.62rem] font-bold uppercase tracking-wider text-gray-400 inline-flex items-center gap-1">
                  Feature &amp; Partner Budgets (6 Pots)
                  <InfoHint
                    label="Feature Budget Pots"
                    text="Dedicated sub-budgets ring-fenced for Surveys, Boosters, Perks, Arena subsidies, Referrals, and 3P fronting. Social Guardrail floors block rewards if a pot dips too low."
                  />
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {FEATURE_POOL_KEYS.map(renderPoolCard)}
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Promotional Spend & Ledger Flow Summary Strip */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-white/10">
        <div className="pt-2 sm:pt-0 sm:pr-4">
          <span className="text-[0.65rem] uppercase font-bold text-gray-400 block">
            Surveys Pot Spend
          </span>
          <span className="text-base font-extrabold font-mono tabular-nums text-white mt-1 block">
            {formatPoints(summary.totals.internalSurveySpentP, sym)}
          </span>
          <span className="text-[0.65rem] text-gray-500">Internal, screen-outs &amp; catalog</span>
        </div>

        <div className="pt-2 sm:pt-0 sm:px-4">
          <span className="text-[0.65rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
            Booster Pot (Surveys)
            <InfoHint
              label="Booster Pot"
              text="Tracks % cash boost premiums paid on surveys (funded exclusively from Booster pot, never Referrals)."
            />
          </span>
          <span className="text-base font-extrabold font-mono tabular-nums text-purple-300 mt-1 block">
            {formatPoints(summary.totals.boosterSpentP, sym)}
          </span>
          <span className="text-[0.65rem] text-gray-500">Survey point % boosts only</span>
        </div>

        <div className="pt-2 sm:pt-0 sm:px-4">
          <span className="text-[0.65rem] uppercase font-bold text-gray-400 block">
            Perks, Levels &amp; Referrals
          </span>
          <span className="text-base font-extrabold font-mono tabular-nums text-white mt-1 block">
            {formatPoints(summary.totals.perkLevelReferralSpentP, sym)}
          </span>
          <span className="text-[0.65rem] text-gray-500">Perks &amp; Referrals pots</span>
        </div>

        <div className="pt-2 sm:pt-0 sm:px-4">
          <span className="text-[0.65rem] uppercase font-bold text-gray-400 block">
            Payouts &amp; Arena
          </span>
          <span className="text-base font-extrabold font-mono tabular-nums text-[#00d4ff] mt-1 block">
            {formatPoints(summary.totals.cashoutSettledP, sym)}{' '}
            <span className="text-xs text-orange-300 font-normal">
              · Arena {formatPoints(summary.totals.arenaSpentP, sym)}
            </span>
          </span>
          <span className="text-[0.65rem] text-gray-500">Settled payouts &amp; arena awards</span>
        </div>

        <div className="pt-2 sm:pt-0 sm:pl-4">
          <span className="text-[0.65rem] uppercase font-bold text-gray-400 inline-flex items-center gap-1">
            Ops / Cap / 3P Ledger
            <InfoHint
              label="Capital In vs Ops Out"
              text="Out = cumulative operational expenses (wages, hosting, marketing). In = capital deposits + settled 3P partner wire payouts."
            />
          </span>
          <span className="text-base font-extrabold font-mono tabular-nums text-white mt-1 block">
            Out {formatPoints(summary.totals.opsExpensesP, sym)}
            <span className="text-gray-500 mx-1">/</span>
            In {formatPoints(summary.totals.capitalDepositedP + summary.totals.thirdPartySettledP, sym)}
          </span>
          <span className="text-[0.65rem] text-gray-500">
            3P Settled: {formatPoints(summary.totals.thirdPartySettledP, sym)}
          </span>
        </div>
      </div>

      {/* Treasury Controls & Warning Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Treasury Operations & Pool Transfers */}
        <form
          onSubmit={handleAdjustSubmit}
          className="lg:col-span-7 bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <Landmark size={16} className="text-[#00d4ff]" />
              <div>
                <h3 className="text-sm font-extrabold uppercase text-white inline-flex items-center gap-1.5">
                  Treasury Operations &amp; Pool Allocation
                  <InfoHint
                    label="Treasury Operations"
                    text="Capital In adds new backing funds; Transfer shifts P between pots without changing Master Balance; 3P Payout logs incoming partner wires (paying off 3P Buffer debt first); Ops Spend records overhead expenses; Set Master reconciles Reserve against bank balances."
                  />
                </h3>
                <p className="text-[0.65rem] text-gray-400">
                  Deposit {sym} into pots, allocate budgets across pools, settle 3P entries, or record ops spend.
                </p>
              </div>
            </div>

            <span className="px-2.5 py-1 rounded-lg bg-[#00d4ff]/15 border border-[#00d4ff]/40 text-[#00d4ff] text-[0.65rem] font-extrabold uppercase whitespace-nowrap shrink-0">
              Unit: Points ({sym})
            </span>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <button
              type="button"
              onClick={() => handleActionModeChange('deposit')}
              className={`px-2.5 py-2 rounded-xl border text-[0.68rem] font-extrabold uppercase flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                adjustAction === 'deposit'
                  ? 'bg-[#00ff88]/15 border-[#00ff88]/50 text-[#00ff88]'
                  : 'bg-black/40 border-white/10 text-gray-400 hover:text-white'
              }`}
            >
              <ArrowUpRight size={13} /> Capital In
            </button>
            <button
              type="button"
              onClick={() => handleActionModeChange('transfer')}
              className={`px-2.5 py-2 rounded-xl border text-[0.68rem] font-extrabold uppercase flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                adjustAction === 'transfer'
                  ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-300'
                  : 'bg-black/40 border-white/10 text-gray-400 hover:text-white'
              }`}
            >
              <ArrowLeftRight size={13} /> Transfer
            </button>
            <button
              type="button"
              onClick={() => handleActionModeChange('settle_3p')}
              className={`px-2.5 py-2 rounded-xl border text-[0.68rem] font-extrabold uppercase flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                adjustAction === 'settle_3p'
                  ? 'bg-[#eb008b]/15 border-[#eb008b]/50 text-[#eb008b]'
                  : 'bg-black/40 border-white/10 text-gray-400 hover:text-white'
              }`}
            >
              <Coins size={13} /> 3P Payout
            </button>
            <button
              type="button"
              onClick={() => handleActionModeChange('expense')}
              className={`px-2.5 py-2 rounded-xl border text-[0.68rem] font-extrabold uppercase flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                adjustAction === 'expense'
                  ? 'bg-red-500/15 border-red-500/50 text-red-300'
                  : 'bg-black/40 border-white/10 text-gray-400 hover:text-white'
              }`}
            >
              <ArrowDownRight size={13} /> Ops Spend
            </button>
            <button
              type="button"
              onClick={() => handleActionModeChange('set_master')}
              className={`col-span-2 sm:col-span-1 px-2.5 py-2 rounded-xl border text-[0.68rem] font-extrabold uppercase flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                adjustAction === 'set_master'
                  ? 'bg-[#00d4ff]/15 border-[#00d4ff]/50 text-[#00d4ff]'
                  : 'bg-black/40 border-white/10 text-gray-400 hover:text-white'
              }`}
            >
              <Sliders size={13} /> Set Master
            </button>
          </div>

          {adjustAction === 'transfer' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 block mb-1">
                  From Pool
                </label>
                <select
                  disabled={!canManageTreasury}
                  value={fromPool}
                  onChange={(e) => setFromPool(e.target.value as FinancePoolKey)}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#00d4ff]"
                >
                  {ALLOCATABLE_POOL_KEYS.map((key) => (
                    <option key={key} value={key}>
                      {POOL_META[key].label} ({formatPoints(summary.pools[key] ?? 0, sym)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 block mb-1">
                  To Pool
                </label>
                <select
                  disabled={!canManageTreasury}
                  value={toPool}
                  onChange={(e) => setToPool(e.target.value as FinancePoolKey)}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#00d4ff]"
                >
                  {ALLOCATABLE_POOL_KEYS.map((key) => (
                    <option key={key} value={key}>
                      {POOL_META[key].label} ({formatPoints(summary.pools[key] ?? 0, sym)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 block mb-1">
                  Transfer Amount ({sym})
                </label>
                <NumericInput
                  allowEmpty
                  min={0}
                  integer
                  label="Transfer Amount"
                  disabled={!canManageTreasury}
                  value={amountRaw.trim() === '' ? null : Number(amountRaw)}
                  onChangeValue={(v) => setAmountRaw(String(v))}
                  onEmpty={() => setAmountRaw('')}
                  placeholder="e.g. 25000"
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white outline-none focus:border-[#00d4ff]"
                />
                <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 mt-1 block">
                  {formatPoints(computedInputP, sym)}
                </span>
              </div>
            </div>
          ) : adjustAction === 'settle_3p' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 block mb-1">
                  3P Partner Settlement ({sym})
                </label>
                <NumericInput
                  allowEmpty
                  min={0}
                  integer
                  label="3P Partner Settlement"
                  disabled={!canManageTreasury}
                  value={amountRaw.trim() === '' ? null : Number(amountRaw)}
                  onChangeValue={(v) => setAmountRaw(String(v))}
                  onEmpty={() => setAmountRaw('')}
                  placeholder="e.g. 120000"
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white outline-none focus:border-[#eb008b]"
                />
                <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 mt-1 block">
                  Repays 3P Buffer first ({current3pDebtP > 0 ? `Debt ${formatPoints(current3pDebtP, sym)}` : 'No debt'}), then remainder below.
                </span>
              </div>
              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 flex items-center gap-1 mb-1">
                  Remainder Destination Pool
                  <InfoHint
                    label="3P Remainder Destination"
                    text="Any excess partner wire funds remaining after clearing negative 3P Buffer debt land in this chosen pot."
                  />
                </label>
                <select
                  disabled={!canManageTreasury}
                  value={overflowPool}
                  onChange={(e) => setOverflowPool(e.target.value as FinancePoolKey)}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#eb008b]"
                >
                  {ALLOCATABLE_POOL_KEYS.map((key) => (
                    <option key={key} value={key}>
                      {POOL_META[key].label} ({formatPoints(summary.pools[key] ?? 0, sym)})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 block mb-1">
                  {adjustAction === 'set_master'
                    ? `Target Master (${sym})`
                    : adjustAction === 'expense'
                      ? `Withdrawal (${sym})`
                      : `Deposit (${sym})`}
                </label>
                <NumericInput
                  allowEmpty
                  min={0}
                  integer
                  label="Adjustment Amount"
                  disabled={!canManageTreasury}
                  value={amountRaw.trim() === '' ? null : Number(amountRaw)}
                  onChangeValue={(v) => setAmountRaw(String(v))}
                  onEmpty={() => setAmountRaw('')}
                  placeholder="e.g. 50000"
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white outline-none focus:border-[#00d4ff]"
                />
                <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 mt-1 block">
                  {formatPoints(computedInputP, sym)}
                </span>
              </div>

              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 block mb-1">
                  {adjustAction === 'set_master'
                    ? 'Adjustment Pool'
                    : adjustAction === 'expense'
                      ? 'Deduct From Pool'
                      : 'Land In Pool'}
                </label>
                <select
                  disabled={!canManageTreasury || adjustAction === 'set_master'}
                  value={adjustAction === 'set_master' ? 'reserve' : targetPool}
                  onChange={(e) => setTargetPool(e.target.value as FinancePoolKey)}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#00d4ff] disabled:opacity-60"
                >
                  {ALLOCATABLE_POOL_KEYS.map((key) => (
                    <option key={key} value={key}>
                      {POOL_META[key].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 block mb-1">
                  Accounting Category
                </label>
                <select
                  disabled={!canManageTreasury}
                  value={opsCategory}
                  onChange={(e) => setOpsCategory(e.target.value as FinanceCategory)}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#00d4ff]"
                >
                  {OPS_CATEGORIES.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="text-[0.65rem] font-bold uppercase text-gray-400 block mb-1">
              Audit Note / Reason
            </label>
            <input
              disabled={!canManageTreasury}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                adjustAction === 'transfer'
                  ? 'e.g. Fund October survey booster budget from Reserve'
                  : adjustAction === 'settle_3p'
                    ? 'e.g. CPX Research November wire payout #INV-409'
                    : 'e.g. Monthly server hosting, Founder capital top-up, Bank sync'
              }
              className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#00d4ff]"
            />
          </div>

          {/* Live Impact Preview */}
          <div className="bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 flex flex-wrap justify-between items-center gap-2 text-xs font-mono tabular-nums">
            {adjustAction === 'transfer' ? (
              <>
                <span className="text-gray-400">
                  {POOL_META[fromPool].label}:{' '}
                  <strong className="text-white">
                    {formatPoints((summary.pools[fromPool] ?? 0) - Math.abs(computedInputP), sym)}
                  </strong>
                </span>
                <span className="text-gray-400">
                  {POOL_META[toPool].label}:{' '}
                  <strong className="text-[#00ff88]">
                    {formatPoints((summary.pools[toPool] ?? 0) + Math.abs(computedInputP), sym)}
                  </strong>
                </span>
                <span className="text-gray-500">Master unchanged ({formatPoints(summary.masterBalanceP, sym)})</span>
              </>
            ) : adjustAction === 'settle_3p' ? (
              <>
                <span className="text-gray-400">
                  Repays 3P Buffer:{' '}
                  <strong className="text-[#eb008b]">{formatPoints(projected3pRepayP, sym)}</strong>
                </span>
                <span className="text-gray-400">
                  To {POOL_META[overflowPool].label}:{' '}
                  <strong className="text-[#00ff88]">{formatPoints(projected3pRemainderP, sym)}</strong>
                </span>
                <span className="text-gray-400">
                  New Master: <strong className="text-white">{formatPoints(projectedMasterP, sym)}</strong>
                </span>
              </>
            ) : (
              <>
                <span className="text-gray-400">
                  Projected Master:{' '}
                  <strong className="text-white">
                    {formatPoints(projectedMasterP, sym)}
                  </strong>
                </span>
                <span className="text-gray-400">
                  Projected Available:{' '}
                  <strong className={projectedAvailableP <= 0 ? 'text-red-400' : 'text-[#00ff88]'}>
                    {formatPoints(projectedAvailableP, sym)}
                  </strong>
                </span>
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            {!canManageTreasury ? (
              <span className="text-xs text-gray-400">
                Read-only view. Only Platform Admin or Super Admin roles can mutate treasury pools.
              </span>
            ) : (
              <span className="text-[0.65rem] text-gray-400">
                Every movement writes double-entry {sym} pool deltas to the immutable ledger.
              </span>
            )}
            <button
              type="submit"
              disabled={!canManageTreasury || submittingAdjust}
              className="px-4 py-2.5 rounded-xl bg-[#00d4ff] hover:opacity-90 text-black text-xs font-extrabold uppercase whitespace-nowrap shrink-0 disabled:opacity-40 transition-opacity"
            >
              {submittingAdjust
                ? 'Posting...'
                : adjustAction === 'transfer'
                  ? 'Move Between Pools'
                  : adjustAction === 'settle_3p'
                    ? 'Record 3P Settlement'
                    : adjustAction === 'set_master'
                      ? 'Set Master Balance'
                      : adjustAction === 'expense'
                        ? 'Record Ops Spend'
                        : 'Record Deposit'}
            </button>
          </div>
        </form>

        {/* Right: Master & Per-Pot Balance Warning Rules CRUD */}
        <div className="lg:col-span-5 bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-amber-300" />
              <div>
                <h3 className="text-sm font-extrabold uppercase text-white inline-flex items-center gap-1.5">
                  Balance Warning Thresholds
                  <InfoHint
                    label="Balance Warning Rules"
                    text="Configures when the treasury alert banner changes to Getting Low (amber) or Low / Critical (orange). Pots stay alert-free unless explicitly configured under the Pots tab."
                  />
                </h3>
                <p className="text-[0.65rem] text-gray-400">
                  Master defaults to {sym}0. Pots have no warnings until manually configured.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 p-1 bg-black/60 border border-white/10 rounded-lg text-[0.65rem] font-bold">
              <button
                type="button"
                onClick={() => setWarningTab('master')}
                className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  warningTab === 'master' ? 'bg-amber-400 text-black' : 'text-gray-400 hover:text-white'
                }`}
              >
                Master ({formatPoints(summary.gettingLowThresholdP, sym)}/{formatPoints(summary.lowThresholdP, sym)})
              </button>
              <button
                type="button"
                onClick={() => setWarningTab('pools')}
                className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  warningTab === 'pools' ? 'bg-[#00d4ff] text-black' : 'text-gray-400 hover:text-white'
                }`}
              >
                Pots ({configuredPotRules.length})
              </button>
            </div>
          </div>

          {warningTab === 'master' ? (
            <div className="space-y-4">
              <div>
                <label className="text-[0.65rem] font-bold uppercase text-gray-400 flex items-center gap-1 mb-1">
                  Master Monitor Basis
                  <InfoHint
                    label="Monitor Basis"
                    text="Available Reserve warns when net unencumbered funds drop after liabilities; Master Balance warns based on gross liquidity."
                  />
                </label>
                <select
                  disabled={!canManageTreasury}
                  value={draftBasis}
                  onChange={(e) => setDraftBasis(e.target.value as TreasuryWarningBasis)}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-bold text-white outline-none focus:border-[#00d4ff]"
                >
                  <option value="available_balance">Available Reserve (Master Balance minus User Obligations)</option>
                  <option value="master_balance">Master Balance (Gross Account Total)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-[0.65rem] font-bold uppercase text-amber-300">
                      Getting Low ({sym})
                    </label>
                  </div>
                  <NumericInput
                    allowEmpty
                    min={0}
                    integer
                    label="Getting Low Threshold"
                    disabled={!canManageTreasury}
                    value={draftGettingLowP.trim() === '' ? null : Number(draftGettingLowP)}
                    onChangeValue={(v) => setDraftGettingLowP(String(v))}
                    onEmpty={() => setDraftGettingLowP('')}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-[0.65rem] font-bold uppercase text-orange-300">
                      Low / Critical ({sym})
                    </label>
                  </div>
                  <NumericInput
                    allowEmpty
                    min={0}
                    integer
                    label="Low / Critical Threshold"
                    disabled={!canManageTreasury}
                    value={draftLowP.trim() === '' ? null : Number(draftLowP)}
                    onChangeValue={(v) => setDraftLowP(String(v))}
                    onEmpty={() => setDraftLowP('')}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white outline-none focus:border-orange-400"
                  />
                </div>
              </div>

              <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1 text-[0.68rem] text-gray-300">
                <div className="flex justify-between font-mono tabular-nums">
                  <span className="text-amber-300">Getting Low</span>
                  <span>
                    &le; {formatPoints(Number.isFinite(parsedGettingLow) ? parsedGettingLow : 0, sym)}
                  </span>
                </div>
                <div className="flex justify-between font-mono tabular-nums">
                  <span className="text-orange-300">Low / Critical</span>
                  <span>
                    &le; {formatPoints(Number.isFinite(parsedLow) ? parsedLow : 0, sym)}
                  </span>
                </div>
                <div className="flex justify-between font-mono tabular-nums">
                  <span className="text-red-300">Empty / Depleted</span>
                  <span>&le; {sym}0</span>
                </div>
              </div>

              {!thresholdsValid && (
                <p className="text-xs text-red-400">
                  Getting Low threshold must be greater than or equal to Low threshold (and both &ge; 0).
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={!canManageTreasury || savingThresholds || (summary.gettingLowThresholdP === 0 && summary.lowThresholdP === 0)}
                  onClick={handleResetMasterToZero}
                  className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[0.68rem] font-bold uppercase text-gray-300 disabled:opacity-40 whitespace-nowrap"
                >
                  Reset to {sym}0
                </button>
                <div className="flex items-center gap-2">
                  {hasUnsavedThresholds && (
                    <button
                      type="button"
                      disabled={savingThresholds}
                      onClick={handleCancelThresholds}
                      className="px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-[0.68rem] font-bold uppercase text-gray-300 hover:text-white whitespace-nowrap"
                    >
                      Revert
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!canManageTreasury || savingThresholds || !thresholdsValid || !hasUnsavedThresholds}
                    onClick={handleSaveThresholds}
                    className="px-3.5 py-2 rounded-xl bg-amber-400 hover:opacity-90 text-black text-[0.68rem] font-extrabold uppercase disabled:opacity-40 whitespace-nowrap"
                  >
                    {savingThresholds ? 'Saving...' : 'Save Master'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Create / Upsert Pot Warning Form */}
              <form onSubmit={handleAddOrSetPotWarning} className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.68rem] font-extrabold uppercase text-[#00d4ff]">
                    Add / Set Pot Warning ({sym})
                  </span>
                  <span className="text-[0.62rem] text-gray-400">
                    Unit: Points ({sym})
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    disabled={!canManageTreasury}
                    value={newPoolKey}
                    onChange={(e) => setNewPoolKey(e.target.value as FinancePoolKey)}
                    className="bg-black/60 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-white outline-none focus:border-[#00d4ff]"
                  >
                    {ALL_POOL_KEYS.map((key) => {
                      const hasRule = Boolean(summary.poolThresholds?.[key]?.enabled);
                      return (
                        <option key={key} value={key}>
                          {POOL_META[key].label} ({formatPoints(summary.pools[key] ?? 0, sym)})
                          {hasRule ? ' ★' : ''}
                        </option>
                      );
                    })}
                  </select>

                  <NumericInput
                    allowEmpty
                    min={newPoolKey === 'third_party' ? undefined : 0}
                    integer
                    label="Pot Getting Low Threshold"
                    disabled={!canManageTreasury}
                    value={newPoolGettingLowRaw.trim() === '' ? null : Number(newPoolGettingLowRaw)}
                    onChangeValue={(v) => setNewPoolGettingLowRaw(String(v))}
                    onEmpty={() => setNewPoolGettingLowRaw('')}
                    placeholder={`Getting Low (${sym})`}
                    className="bg-black/60 border border-white/15 rounded-lg px-2.5 py-2 text-xs font-mono tabular-nums text-white outline-none focus:border-amber-400"
                  />

                  <NumericInput
                    allowEmpty
                    min={newPoolKey === 'third_party' ? undefined : 0}
                    integer
                    label="Pot Low Threshold"
                    disabled={!canManageTreasury}
                    value={newPoolLowRaw.trim() === '' ? null : Number(newPoolLowRaw)}
                    onChangeValue={(v) => setNewPoolLowRaw(String(v))}
                    onEmpty={() => setNewPoolLowRaw('')}
                    placeholder={`Low (${sym})`}
                    className="bg-black/60 border border-white/15 rounded-lg px-2.5 py-2 text-xs font-mono tabular-nums text-white outline-none focus:border-orange-400"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.62rem] text-gray-500">
                    {newPoolKey === 'third_party'
                      ? 'Negative thresholds allowed on 3P Buffer (e.g. -250 for borrowed cap).'
                      : 'Pots stay alert-free until manually added here.'}
                  </span>
                  <button
                    type="submit"
                    disabled={!canManageTreasury || busyPool === newPoolKey}
                    className="px-3 py-1.5 rounded-lg bg-[#00d4ff] hover:opacity-90 text-black text-[0.68rem] font-extrabold uppercase flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-40"
                  >
                    <Plus size={12} /> {busyPool === newPoolKey ? 'Saving...' : 'Set Pot Rule'}
                  </button>
                </div>
              </form>

              {/* Active Pot Rules List (Read / Update / Toggle / Delete) */}
              {configuredPotRules.length === 0 ? (
                <div className="py-6 px-4 text-center border border-dashed border-white/10 rounded-xl">
                  <p className="text-xs text-gray-400">
                    No pot warnings configured. All 10 pots default to no warning until manually set above.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {configuredPotRules.map((rule) => {
                    const pMeta = POOL_META[rule.pool];
                    const edit = potEdits[rule.pool] ?? {
                      gettingLow: String(rule.gettingLowThresholdP),
                      low: String(rule.lowThresholdP),
                    };
                    const dirty =
                      Math.trunc(Number(edit.gettingLow)) !== rule.gettingLowThresholdP ||
                      Math.trunc(Number(edit.low)) !== rule.lowThresholdP;
                    const st = potStatusMeta(rule.status);
                    const isBusy = busyPool === rule.pool;

                    return (
                      <div
                        key={rule.pool}
                        className="bg-black/45 border border-white/10 rounded-xl p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`text-xs font-extrabold uppercase ${pMeta.accentClass}`}>
                              {pMeta.label}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded border text-[0.58rem] font-bold uppercase ${st.badgeClass}`}>
                              {st.label}
                            </span>
                            <span className="text-[0.65rem] font-mono tabular-nums text-gray-300">
                              Bal: {formatPoints(rule.balanceP, sym)}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!canManageTreasury || isBusy}
                              onClick={() => handleTogglePotRule(rule.pool)}
                              title={rule.enabled ? 'Pause pot alert' : 'Enable pot alert'}
                              className={`px-2 py-1 rounded-lg border text-[0.6rem] font-bold uppercase flex items-center gap-1 whitespace-nowrap ${
                                rule.enabled
                                  ? 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
                                  : 'bg-white/5 border-white/15 text-gray-400'
                              }`}
                            >
                              {rule.enabled ? <Bell size={11} /> : <BellOff size={11} />}
                              {rule.enabled ? 'On' : 'Paused'}
                            </button>
                            <button
                              type="button"
                              disabled={!canManageTreasury || isBusy}
                              onClick={() => handleDeletePotRule(rule.pool)}
                              title="Delete rule (restore default no warning)"
                              className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                          <div>
                            <label className="text-[0.6rem] uppercase font-bold text-amber-300 block mb-0.5">
                              Getting Low ({sym})
                            </label>
                            <NumericInput
                              allowEmpty
                              min={rule.pool === 'third_party' ? undefined : 0}
                              integer
                              label="Getting Low"
                              disabled={!canManageTreasury || isBusy}
                              value={edit.gettingLow.trim() === '' ? null : Number(edit.gettingLow)}
                              onChangeValue={(v) =>
                                setPotEdits((prev) => ({
                                  ...prev,
                                  [rule.pool]: { ...edit, gettingLow: String(v) },
                                }))
                              }
                              onEmpty={() =>
                                setPotEdits((prev) => ({
                                  ...prev,
                                  [rule.pool]: { ...edit, gettingLow: '' },
                                }))
                              }
                              className="w-full bg-black/60 border border-white/15 rounded-lg px-2 py-1 text-xs font-mono tabular-nums text-white outline-none focus:border-amber-400"
                            />
                          </div>
                          <div>
                            <label className="text-[0.6rem] uppercase font-bold text-orange-300 block mb-0.5">
                              Low ({sym})
                            </label>
                            <NumericInput
                              allowEmpty
                              min={rule.pool === 'third_party' ? undefined : 0}
                              integer
                              label="Low"
                              disabled={!canManageTreasury || isBusy}
                              value={edit.low.trim() === '' ? null : Number(edit.low)}
                              onChangeValue={(v) =>
                                setPotEdits((prev) => ({
                                  ...prev,
                                  [rule.pool]: { ...edit, low: String(v) },
                                }))
                              }
                              onEmpty={() =>
                                setPotEdits((prev) => ({
                                  ...prev,
                                  [rule.pool]: { ...edit, low: '' },
                                }))
                              }
                              className="w-full bg-black/60 border border-white/15 rounded-lg px-2 py-1 text-xs font-mono tabular-nums text-white outline-none focus:border-orange-400"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={!canManageTreasury || isBusy || !dirty}
                            onClick={() => handleSaveExistingPotRule(rule.pool)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#00d4ff] hover:opacity-90 text-black text-[0.65rem] font-extrabold uppercase disabled:opacity-35 whitespace-nowrap"
                          >
                            {isBusy ? 'Saving...' : 'Update'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Point Valuation (£, €, $) */}
      {(() => {
        const parsedGbp = Number(draftPPerGbp);
        const parsedEur = Number(draftPPerEur);
        const parsedUsd = Number(draftPPerUsd);
        const valid = (v: number) => Number.isFinite(v) && v >= 0.01 && v <= 1_000_000;
        const ratesValid = valid(parsedGbp) && valid(parsedEur) && valid(parsedUsd);
        const hasUnsavedRates =
          Number(draftPPerGbp) !== (summary.pPerGbp ?? 100) ||
          Number(draftPPerEur) !== (summary.pPerEur ?? 100) ||
          Number(draftPPerUsd) !== (summary.pPerUsd ?? 100);
        const perUnit = (v: number, fiat: string) =>
          valid(v) ? `1 ${sym} = ${fiat}${(1 / v).toFixed(4)}` : 'Invalid rate';

        return (
          <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <Coins size={16} className="text-[#00ff88]" />
                <div>
                  <h3 className="text-sm font-extrabold uppercase text-white inline-flex items-center gap-1.5">
                    Point Valuation ({sym} → £ / € / $)
                    <InfoHint
                      label="Fiat Valuation Rates"
                      text="Defines how many platform points equal £1 / €1 / $1 for treasury fiat reference readouts and payout valuation calculations."
                    />
                  </h3>
                  <p className="text-[0.65rem] text-gray-400">
                    Set how many {sym} equal 1 unit of fiat currency. Fiat display remains <strong className="text-gray-200">£</strong> for now; € and $ are stored for future use.
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-[#00ff88]/10 border border-[#00ff88]/30 text-[#00ff88] text-[0.62rem] font-extrabold uppercase whitespace-nowrap">
                Active Display: £ (GBP)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-black/40 border border-white/10 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[0.65rem] font-extrabold uppercase text-white">
                    {sym} per £1.00 (GBP)
                  </label>
                  <span className="text-[0.6rem] font-bold uppercase text-[#00ff88]">Displayed</span>
                </div>
                <NumericInput
                  allowEmpty
                  min={0.01}
                  max={1000000}
                  integer={false}
                  label="Points per GBP"
                  disabled={!canManageTreasury}
                  value={draftPPerGbp.trim() === '' ? null : Number(draftPPerGbp)}
                  onChangeValue={(v) => setDraftPPerGbp(String(v))}
                  onEmpty={() => setDraftPPerGbp('')}
                  className="w-full bg-black/60 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white outline-none focus:border-[#00ff88]"
                />
                <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 block">
                  {perUnit(parsedGbp, '£')}
                </span>
              </div>

              <div className="bg-black/40 border border-white/10 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[0.65rem] font-extrabold uppercase text-white">
                    {sym} per €1.00 (EUR)
                  </label>
                  <span className="text-[0.6rem] font-bold uppercase text-gray-500">Stored</span>
                </div>
                <NumericInput
                  allowEmpty
                  min={0.01}
                  max={1000000}
                  integer={false}
                  label="Points per EUR"
                  disabled={!canManageTreasury}
                  value={draftPPerEur.trim() === '' ? null : Number(draftPPerEur)}
                  onChangeValue={(v) => setDraftPPerEur(String(v))}
                  onEmpty={() => setDraftPPerEur('')}
                  className="w-full bg-black/60 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white outline-none focus:border-[#00d4ff]"
                />
                <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 block">
                  {perUnit(parsedEur, '€')}
                </span>
              </div>

              <div className="bg-black/40 border border-white/10 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[0.65rem] font-extrabold uppercase text-white">
                    {sym} per $1.00 (USD)
                  </label>
                  <span className="text-[0.6rem] font-bold uppercase text-gray-500">Stored</span>
                </div>
                <NumericInput
                  allowEmpty
                  min={0.01}
                  max={1000000}
                  integer={false}
                  label="Points per USD"
                  disabled={!canManageTreasury}
                  value={draftPPerUsd.trim() === '' ? null : Number(draftPPerUsd)}
                  onChangeValue={(v) => setDraftPPerUsd(String(v))}
                  onEmpty={() => setDraftPPerUsd('')}
                  className="w-full bg-black/60 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-white outline-none focus:border-[#eb008b]"
                />
                <span className="text-[0.65rem] font-mono tabular-nums text-gray-400 block">
                  {perUnit(parsedUsd, '$')}
                </span>
              </div>
            </div>

            {!ratesValid && (
              <p className="text-xs text-red-400">
                Each rate must be between 0.01 and 1,000,000 {sym} per currency unit.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[0.65rem] text-gray-400">
                {canManageTreasury
                  ? 'Changes are audit-logged and applied to £ reference values in Finance.'
                  : 'Read-only view. Only Platform Admin or Super Admin roles can edit valuation rates.'}
              </span>
              <div className="flex items-center gap-2">
                {hasUnsavedRates && (
                  <button
                    type="button"
                    disabled={savingRates}
                    onClick={handleRevertRates}
                    className="px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-[0.68rem] font-bold uppercase text-gray-300 hover:text-white whitespace-nowrap"
                  >
                    Revert
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canManageTreasury || savingRates || !ratesValid || !hasUnsavedRates}
                  onClick={handleSaveRates}
                  className="px-3.5 py-2 rounded-xl bg-[#00ff88] hover:opacity-90 text-black text-[0.68rem] font-extrabold uppercase disabled:opacity-40 whitespace-nowrap"
                >
                  {savingRates ? 'Saving...' : 'Save Rates'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Immutable Financial Ledger Table */}
      <div className="bg-[#0d0d14] border border-white/10 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold uppercase text-white">Immutable Financial Ledger</h3>
            <p className="text-[0.65rem] text-gray-400">
              Every pool transfer, 3P settlement, survey + booster split, perk claim, cashout, and adjustment.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterPool}
              onChange={(e) => setFilterPool(e.target.value)}
              className="bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
            >
              <option value="all">All Pools</option>
              {ALL_POOL_KEYS.map((key) => (
                <option key={key} value={key}>
                  Pool: {POOL_META[key].label}
                </option>
              ))}
            </select>

            <select
              value={filterEntryType}
              onChange={(e) => setFilterEntryType(e.target.value)}
              className="bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
            >
              <option value="all">All Event Types</option>
              {(Object.keys(ENTRY_TYPE_LABELS) as FinanceEntryType[]).map((key) => (
                <option key={key} value={key}>
                  {ENTRY_TYPE_LABELS[key]}
                </option>
              ))}
            </select>

            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
            >
              <option value="all">All Categories</option>
              {(Object.keys(CATEGORY_LABELS) as FinanceCategory[]).map((key) => (
                <option key={key} value={key}>
                  {CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold uppercase text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Download size={13} /> Download CSV
            </button>
          </div>
        </div>

        {summary.recentEntries.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-white/10 rounded-xl space-y-2">
            <p className="text-xs text-gray-400">
              No financial ledger records match these filters on {selectedPlatform.toUpperCase()} yet.
            </p>
            {(filterEntryType !== 'all' || filterCategory !== 'all' || filterPool !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setFilterEntryType('all');
                  setFilterCategory('all');
                  setFilterPool('all');
                }}
                className="px-3 py-1.5 rounded-lg bg-[#00d4ff]/20 text-[#00d4ff] text-xs font-bold uppercase"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[0.65rem] uppercase text-gray-400">
                  <th className="py-2.5 pr-3">Time</th>
                  <th className="py-2.5 pr-3">Event &amp; Category</th>
                  <th className="py-2.5 pr-3">Pool Movements &amp; Details</th>
                  <th className="py-2.5 pr-3 text-right">
                    <span className="inline-flex items-center justify-end gap-1">
                      Master Δ
                      <InfoHint
                        label="Master Balance Delta"
                        text="Net change to total platform liquidity for this entry. Internal pool transfers and user credits show '—' because total cash stays inside the system."
                      />
                    </span>
                  </th>
                  <th className="py-2.5 pr-3 text-right">
                    <span className="inline-flex items-center justify-end gap-1">
                      Users Δ
                      <InfoHint
                        label="User Liability Delta"
                        text="Change in aggregate member wallet obligations (+ credits a user wallet; - deducts or moves to cashout escrow)."
                      />
                    </span>
                  </th>
                  <th className="py-2.5 pr-3 text-right">
                    <span className="inline-flex items-center justify-end gap-1">
                      3P Margin
                      <InfoHint
                        label="3P Margin"
                        text="Platform margin accrued from third-party partner survey completions."
                      />
                    </span>
                  </th>
                  <th className="py-2.5 text-right">Master After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {summary.recentEntries.map((row) => {
                  const poolMoves = formatPoolDeltaEntries(row.poolDeltas);
                  return (
                    <tr key={row.id} className="hover:bg-white/[0.03] transition-colors">
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-[0.68rem] text-gray-400 whitespace-nowrap">
                        {new Date(row.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <span className="font-bold text-white block">
                          {ENTRY_TYPE_LABELS[row.entryType] ?? row.entryType}
                        </span>
                        <span className="text-[0.65rem] text-gray-400">
                          {CATEGORY_LABELS[row.category] ?? row.category}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 max-w-[340px] space-y-1">
                        <span className="text-gray-200 block truncate" title={row.note}>
                          {row.note || '—'}
                        </span>
                        {poolMoves.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {poolMoves.map((move) => (
                              <span
                                key={move.pool}
                                className={`px-1.5 py-0.5 rounded border text-[0.6rem] font-mono tabular-nums whitespace-nowrap ${
                                  move.delta > 0
                                    ? 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
                                    : 'bg-red-500/10 border-red-500/30 text-red-200'
                                }`}
                              >
                                {POOL_META[move.pool].label} {formatPoints(move.delta, sym, true)}
                              </span>
                            ))}
                          </div>
                        )}
                        <span className="text-[0.65rem] text-gray-500 block truncate">
                          {[
                            row.username ? `User: ${row.username}` : null,
                            row.staffName ? `Staff: ${row.staffName}` : null,
                            row.referenceId ? `Ref: ${row.referenceId.slice(0, 14)}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'System event'}
                        </span>
                      </td>
                      <td
                        className={`py-2.5 pr-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                          row.masterDeltaP > 0
                            ? 'text-[#00ff88]'
                            : row.masterDeltaP < 0
                              ? 'text-red-400'
                              : 'text-gray-500'
                        }`}
                      >
                        {row.masterDeltaP === 0 ? '—' : formatPoints(row.masterDeltaP, sym, true)}
                      </td>
                      <td
                        className={`py-2.5 pr-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                          row.userDeltaP > 0
                            ? 'text-amber-300'
                            : row.userDeltaP < 0
                              ? 'text-[#00d4ff]'
                              : 'text-gray-500'
                        }`}
                      >
                        {row.userDeltaP === 0 ? '—' : formatPoints(row.userDeltaP, sym, true)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#eb008b] whitespace-nowrap">
                        {row.entryType !== 'arena_rake' && row.platformEarnedP > 0 ? formatPoints(row.platformEarnedP, sym, true) : '—'}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="text-white font-bold block">{formatPoints(row.masterBalanceAfterP, sym)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Floating Save Bar for Threshold Changes */}
      <FloatingSaveBar
        visible={canManageTreasury && hasUnsavedThresholds}
        title="Unsaved Warning Thresholds"
        subtitle={`${selectedPlatform.toUpperCase()} · ${draftBasis === 'master_balance' ? 'Master Bank Balance' : 'Available Reserve'}`}
        saveLabel="Save Warning Rules"
        saving={savingThresholds}
        saveDisabled={!thresholdsValid}
        onSave={handleSaveThresholds}
        onCancel={handleCancelThresholds}
      />
    </div>
  );
}
