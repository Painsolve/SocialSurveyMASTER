import { useEffect, useRef, useState } from 'react';
import { Calendar, Edit3, Gift, Plus, ShieldCheck, Target, Trash2, Trophy, X, Zap } from 'lucide-react';
import { dataService } from '../../services/dataService';
import {
  isArenaPerkMetric,
  type AdminPerk,
  type BadgeDefinition,
  type LoyaltyConfig,
  type PerkCriterionMetric,
  type PerkCriterionScope,
  type PerkIconKey,
  type PerkOption,
  type PerkType,
} from '../../types';
import FloatingSaveBar from '../FloatingSaveBar';
import InfoHint from './InfoHint';
import NumericInput, { NumericScopeProvider, useNumericValidationScope } from './NumericInput';

interface PerkStudioProps {
  selectedPlatform: string;
  perks: AdminPerk[];
  availableDropTables?: Array<{ key: string; label: string }>;
  arenaEnabled?: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

interface CriterionDraft {
  metric: PerkCriterionMetric;
  label: string;
  target: number;
  unit: string;
  scope: PerkCriterionScope;
  requireCleanReplay?: boolean;
}

interface MetricOption {
  value: PerkCriterionMetric;
  label: string;
  defaultLabel: string;
  defaultTarget: number;
  defaultUnit: string;
  group: 'core' | 'arena';
}

const METRIC_OPTIONS: MetricOption[] = [
  { value: 'total_earned', label: 'Earnings (P)', defaultLabel: 'Earnings', defaultTarget: 1000, defaultUnit: 'P', group: 'core' },
  { value: 'surveys_completed', label: 'Surveys Completed', defaultLabel: 'Surveys', defaultTarget: 5, defaultUnit: '', group: 'core' },
  { value: 'survey_screenouts', label: 'Survey Screen-Outs', defaultLabel: 'Screen-Outs', defaultTarget: 1, defaultUnit: '', group: 'core' },
  { value: 'perks_claimed', label: 'Perks Claimed', defaultLabel: 'Perks Claimed', defaultTarget: 3, defaultUnit: '', group: 'core' },
  { value: 'referrals_count', label: 'Referrals Invited', defaultLabel: 'Referrals', defaultTarget: 2, defaultUnit: '', group: 'core' },
  { value: 'membership_days', label: 'Membership Days', defaultLabel: 'Membership', defaultTarget: 30, defaultUnit: 'Days', group: 'core' },
  { value: 'user_level', label: 'User Level', defaultLabel: 'Level', defaultTarget: 5, defaultUnit: 'LVL', group: 'core' },
  { value: 'chat_messages', label: 'Chat Messages Sent', defaultLabel: 'Chat Messages', defaultTarget: 10, defaultUnit: '', group: 'core' },
  { value: 'profile_completeness', label: 'Profile Completeness (%)', defaultLabel: 'Profile Completeness', defaultTarget: 100, defaultUnit: '%', group: 'core' },
  // Arena & Tile-Clearing Blitz
  { value: 'arena_matches_played', label: 'Arena Matches Played', defaultLabel: 'Arena Matches', defaultTarget: 3, defaultUnit: '', group: 'arena' },
  { value: 'arena_matches_settled', label: 'Arena Matches Settled', defaultLabel: 'Settled Matches', defaultTarget: 2, defaultUnit: '', group: 'arena' },
  { value: 'arena_unique_formats', label: 'Unique Arena Formats', defaultLabel: 'Arena Formats', defaultTarget: 2, defaultUnit: '', group: 'arena' },
  { value: 'arena_wins', label: 'Arena Wins (P or XP)', defaultLabel: 'Arena Wins', defaultTarget: 1, defaultUnit: '', group: 'arena' },
  { value: 'arena_podium_finishes', label: 'Arena Podium (Top 3)', defaultLabel: 'Podium Finishes', defaultTarget: 1, defaultUnit: '', group: 'arena' },
  { value: 'arena_prizes_won_p', label: 'Arena Prizes Won (P)', defaultLabel: 'Arena Prizes', defaultTarget: 200, defaultUnit: 'P', group: 'arena' },
  { value: 'arena_xp_won', label: 'Arena XP Earned', defaultLabel: 'Arena XP', defaultTarget: 100, defaultUnit: 'XP', group: 'arena' },
  { value: 'arena_best_score', label: 'Tile Blitz Best Score', defaultLabel: 'Best Score', defaultTarget: 1000, defaultUnit: '', group: 'arena' },
  { value: 'arena_peak_multiplier', label: 'Tile Blitz Peak Multiplier', defaultLabel: 'Peak Multiplier', defaultTarget: 2, defaultUnit: 'x', group: 'arena' },
  { value: 'arena_max_chain', label: 'Tile Blitz Max Chain', defaultLabel: 'Max Chain', defaultTarget: 4, defaultUnit: '', group: 'arena' },
  { value: 'arena_tiles_cleared', label: 'Tile Blitz Tiles Cleared', defaultLabel: 'Tiles Cleared', defaultTarget: 200, defaultUnit: '', group: 'arena' },
  { value: 'arena_move_accuracy_pct', label: 'Tile Blitz Move Accuracy (%)', defaultLabel: 'Move Accuracy', defaultTarget: 80, defaultUnit: '%', group: 'arena' },
];

const ICON_OPTIONS: Array<{ value: PerkIconKey; label: string }> = [
  { value: 'gift', label: 'Gift' },
  { value: 'zap', label: 'Bolt / Question' },
  { value: 'target', label: 'Target / Mission' },
  { value: 'calendar', label: 'Calendar / Milestone' },
  { value: 'trophy', label: 'Trophy / Loyalty' },
];

const PERK_TYPE_HELP: Record<PerkType, string> = {
  gift: 'Instant claimable bonus. Optionally gate behind a minimum user level.',
  simple: 'Poll or quick prompt with selectable answer options (or 1-click claim if options are empty).',
  assignment: 'Task-based mission tracking live user earnings, surveys, referrals, or actions.',
  milestone: 'Long-term achievement tracking lifetime progress (membership days, lifetime P, level).',
  loyalty: 'Daily check-in streak or cumulative active days stamp card.',
};

function defaultIconForType(type: PerkType): PerkIconKey {
  switch (type) {
    case 'assignment':
      return 'target';
    case 'milestone':
      return 'calendar';
    case 'simple':
      return 'zap';
    case 'loyalty':
      return 'trophy';
    default:
      return 'gift';
  }
}

function defaultCriteriaForType(type: PerkType): CriterionDraft[] {
  if (type === 'assignment') {
    return [
      { metric: 'total_earned', label: 'Earnings', target: 1000, unit: 'P', scope: 'since_perk_start' },
      { metric: 'surveys_completed', label: 'Surveys', target: 5, unit: '', scope: 'since_perk_start' },
    ];
  }
  if (type === 'milestone') {
    return [{ metric: 'membership_days', label: 'Membership', target: 30, unit: 'Days', scope: 'lifetime' }];
  }
  return [];
}

function defaultOptionsForType(type: PerkType): PerkOption[] {
  if (type === 'simple') {
    return [
      { id: 'opt_1', label: 'Option A', value: 'option_a' },
      { id: 'opt_2', label: 'Option B', value: 'option_b' },
    ];
  }
  return [];
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderIconBadge(iconKey: string) {
  switch (iconKey) {
    case 'target':
      return <Target size={14} />;
    case 'calendar':
      return <Calendar size={14} />;
    case 'zap':
      return <Zap size={14} />;
    case 'trophy':
      return <Trophy size={14} />;
    default:
      return <Gift size={14} />;
  }
}

export default function PerkStudio({
  selectedPlatform,
  perks,
  availableDropTables = [],
  arenaEnabled = true,
  onRefresh,
  onNotify,
}: PerkStudioProps) {
  const dropTableOptions =
    availableDropTables.length > 0
      ? availableDropTables
      : [{ key: 'default', label: 'Mystery Chest (Default)' }];
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPerkId, setEditingPerkId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const perkScope = useNumericValidationScope();
  const [perkResetTick, setPerkResetTick] = useState(0);

  // Staged card toggle changes (isActive / isGlobalSlot)
  const [pendingToggles, setPendingToggles] = useState<
    Record<string, { isActive?: boolean; isGlobalSlot?: boolean }>
  >({});

  // Form state
  const [type, setType] = useState<PerkType>('gift');
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [iconKey, setIconKey] = useState<PerkIconKey>('gift');
  const [reward, setReward] = useState<number>(250);
  const [exp, setExp] = useState<number>(100);
  const [dropCount, setDropCount] = useState<number>(0);
  const [dropTableKey, setDropTableKey] = useState<string>('default');
  const [badgeKey, setBadgeKey] = useState<string>('');
  const [badgeOptions, setBadgeOptions] = useState<BadgeDefinition[]>([]);
  const [isGlobalSlot, setIsGlobalSlot] = useState(false);
  const [minLevel, setMinLevel] = useState<number>(1);
  const [expiresAtLocal, setExpiresAtLocal] = useState<string>('');

  // Type-specific drafts
  const [criteriaList, setCriteriaList] = useState<CriterionDraft[]>([]);
  const [optionsList, setOptionsList] = useState<PerkOption[]>([]);
  const [loyaltyConfig, setLoyaltyConfig] = useState<LoyaltyConfig>({
    targetDays: 7,
    mode: 'consecutive_streak',
    label: '7-Day Login Streak',
  });
  const [savedFormSnapshot, setSavedFormSnapshot] = useState<string>('');

  const buildFormSnapshot = (state: {
    type: PerkType;
    title: string;
    slug: string;
    description: string;
    iconKey: PerkIconKey;
    reward: number;
    exp: number;
    dropCount: number;
    dropTableKey: string;
    badgeKey: string;
    isGlobalSlot: boolean;
    minLevel: number;
    expiresAtLocal: string;
    criteriaList: CriterionDraft[];
    optionsList: PerkOption[];
    loyaltyConfig: LoyaltyConfig;
  }) => JSON.stringify(state);

  const currentFormSnapshot = buildFormSnapshot({
    type,
    title,
    slug,
    description,
    iconKey,
    reward,
    exp,
    dropCount,
    dropTableKey,
    badgeKey,
    isGlobalSlot,
    minLevel,
    expiresAtLocal,
    criteriaList,
    optionsList,
    loyaltyConfig,
  });

  const resetForm = (nextType: PerkType = 'gift') => {
    const nextIcon = defaultIconForType(nextType);
    const nextCriteria = defaultCriteriaForType(nextType);
    const nextOptions = defaultOptionsForType(nextType);
    const nextLoyalty: LoyaltyConfig = { targetDays: 7, mode: 'consecutive_streak', label: '7-Day Login Streak' };
    setEditingPerkId(null);
    setType(nextType);
    setTitle('');
    setSlug('');
    setDescription('');
    setIconKey(nextIcon);
    setReward(250);
    setExp(100);
    setDropCount(0);
    setDropTableKey('default');
    setIsGlobalSlot(false);
    setMinLevel(1);
    setExpiresAtLocal('');
    setCriteriaList(nextCriteria);
    setOptionsList(nextOptions);
    setLoyaltyConfig(nextLoyalty);
    setSavedFormSnapshot(
      buildFormSnapshot({
        type: nextType,
        title: '',
        slug: '',
        description: '',
        iconKey: nextIcon,
        reward: 250,
        exp: 100,
        dropCount: 0,
        dropTableKey: 'default',
        badgeKey: '',
        isGlobalSlot: false,
        minLevel: 1,
        expiresAtLocal: '',
        criteriaList: nextCriteria,
        optionsList: nextOptions,
        loyaltyConfig: nextLoyalty,
      })
    );
    setPerkResetTick((t) => t + 1);
  };

  useEffect(() => {
    setPendingToggles({});
    setEditorOpen(false);
    setConfirmDeleteId(null);
    setBadgeKey('');
    resetForm('gift');
    let cancelled = false;
    dataService
      .getAdminBadges(selectedPlatform)
      .then((res) => {
        if (!cancelled) setBadgeOptions(res.badges);
      })
      .catch(() => {
        if (!cancelled) setBadgeOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPlatform]);

  const scrollToEditor = () => {
    requestAnimationFrame(() => {
      editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const applyEditForm = (perk: AdminPerk) => {
    const nextIcon = perk.iconKey ?? defaultIconForType(perk.type);
    const nextMinLevel = perk.eligibilityRules?.minLevel ?? 1;
    const nextExpires = toDatetimeLocalValue(perk.expiresAt);
    const nextCriteria =
      perk.type === 'assignment' || perk.type === 'milestone'
        ? perk.criteria.length > 0
          ? perk.criteria.map((c) => ({
              metric: c.metric,
              label: c.label,
              target: c.target,
              unit: c.unit ?? '',
              scope: c.scope ?? (perk.type === 'assignment' ? 'since_perk_start' : 'lifetime'),
              requireCleanReplay: Boolean(c.requireCleanReplay),
            }))
          : defaultCriteriaForType(perk.type)
        : [];
    const nextOptions = perk.type === 'simple' ? perk.options ?? [] : [];
    const nextLoyalty = perk.loyaltyConfig ?? {
      targetDays: 7,
      mode: 'consecutive_streak',
      label: '7-Day Login Streak',
    };

    const nextDropCount = Math.max(0, Math.min(5, perk.dropCount ?? 0));
    const nextDropTableKey = perk.dropTableKey || 'default';
    const nextBadgeKey = perk.badgeKey || '';
    setEditingPerkId(perk.id);
    setType(perk.type);
    setTitle(perk.title);
    setSlug(perk.slug);
    setDescription(perk.description);
    setIconKey(nextIcon);
    setReward(perk.reward);
    setExp(perk.exp);
    setDropCount(nextDropCount);
    setDropTableKey(nextDropTableKey);
    setBadgeKey(nextBadgeKey);
    setIsGlobalSlot(perk.isGlobalSlot);
    setMinLevel(nextMinLevel);
    setExpiresAtLocal(nextExpires);
    setCriteriaList(nextCriteria);
    setOptionsList(nextOptions);
    setLoyaltyConfig(nextLoyalty);
    setSavedFormSnapshot(
      buildFormSnapshot({
        type: perk.type,
        title: perk.title,
        slug: perk.slug,
        description: perk.description,
        iconKey: nextIcon,
        reward: perk.reward,
        exp: perk.exp,
        dropCount: nextDropCount,
        dropTableKey: nextDropTableKey,
        badgeKey: nextBadgeKey,
        isGlobalSlot: perk.isGlobalSlot,
        minLevel: nextMinLevel,
        expiresAtLocal: nextExpires,
        criteriaList: nextCriteria,
        optionsList: nextOptions,
        loyaltyConfig: nextLoyalty,
      })
    );
    setEditorOpen(true);
    setPerkResetTick((t) => t + 1);
    scrollToEditor();
  };

  const openCreateForm = () => {
    if (editorOpen && currentFormSnapshot !== savedFormSnapshot) {
      return;
    }
    if (editorOpen && !editingPerkId) {
      setEditorOpen(false);
      return;
    }
    resetForm('gift');
    setEditorOpen(true);
    scrollToEditor();
  };

  const openEditForm = (perk: AdminPerk) => {
    const formHasUnsaved = editorOpen && currentFormSnapshot !== savedFormSnapshot;
    if (formHasUnsaved) {
      return;
    }
    if (editorOpen && editingPerkId === perk.id) {
      setEditorOpen(false);
      resetForm('gift');
      return;
    }
    if (editorOpen && editingPerkId !== perk.id) {
      setEditorOpen(false);
      requestAnimationFrame(() => applyEditForm(perk));
      return;
    }
    applyEditForm(perk);
  };

  const handleTypeChange = (nextType: PerkType) => {
    setType(nextType);
    if (!editingPerkId) {
      setIconKey(defaultIconForType(nextType));
    }
    if ((nextType === 'assignment' || nextType === 'milestone') && criteriaList.length === 0) {
      setCriteriaList(defaultCriteriaForType(nextType));
    }
    if (nextType === 'simple' && optionsList.length === 0) {
      setOptionsList(defaultOptionsForType('simple'));
    }
  };

  const setExpiryPresetHours = (hours: number | null) => {
    if (hours === null) {
      setExpiresAtLocal('');
      return;
    }
    const target = new Date(Date.now() + hours * 3600 * 1000);
    setExpiresAtLocal(toDatetimeLocalValue(target.toISOString()));
  };

  const addCriterionRow = () => {
    setCriteriaList((prev) => [
      ...prev,
      {
        metric: 'surveys_completed',
        label: 'Surveys',
        target: 3,
        unit: '',
        scope: type === 'assignment' ? 'since_perk_start' : 'lifetime',
      },
    ]);
  };

  const updateCriterionRow = (idx: number, patch: Partial<CriterionDraft>) => {
    setCriteriaList((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        if (patch.metric && patch.metric !== row.metric) {
          const preset = METRIC_OPTIONS.find((m) => m.value === patch.metric);
          const nextIsArena = isArenaPerkMetric(patch.metric);
          const prevIsArena = isArenaPerkMetric(row.metric);
          return {
            ...row,
            metric: patch.metric,
            label: preset?.defaultLabel ?? row.label,
            unit: preset?.defaultUnit ?? '',
            target: preset?.defaultTarget ?? row.target,
            requireCleanReplay: nextIsArena ? (prevIsArena ? Boolean(row.requireCleanReplay) : true) : false,
          };
        }
        return { ...row, ...patch };
      })
    );
  };

  const removeCriterionRow = (idx: number) => {
    setCriteriaList((prev) => prev.filter((_, i) => i !== idx));
    setPerkResetTick((t) => t + 1);
  };

  const addOptionRow = () => {
    const nextIdx = optionsList.length + 1;
    setOptionsList((prev) => [
      ...prev,
      { id: `opt_${Date.now()}_${nextIdx}`, label: `Choice ${nextIdx}`, value: `choice_${nextIdx}` },
    ]);
  };

  const updateOptionRow = (idx: number, label: string, customValue?: string) => {
    setOptionsList((prev) =>
      prev.map((opt, i) => {
        if (i !== idx) return opt;
        const autoValue =
          customValue !== undefined
            ? customValue
            : label
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9_-]+/g, '_')
                .replace(/^_+|_+$/g, '') || `opt_${i + 1}`;
        return { ...opt, label, value: autoValue };
      })
    );
  };

  const removeOptionRow = (idx: number) => {
    setOptionsList((prev) => prev.filter((_, i) => i !== idx));
  };

  const isFormDirty = editorOpen && (currentFormSnapshot !== savedFormSnapshot || perkScope.hasDirtyInvalid);
  const pendingToggleEntries = Object.entries(pendingToggles);
  const hasPendingToggles = pendingToggleEntries.length > 0;
  const hasUnsavedChanges = isFormDirty || hasPendingToggles;

  const handleSaveAll = async () => {
    if (editorOpen && !perkScope.validateOrNotify(onNotify)) {
      return;
    }
    if (isFormDirty && (!title.trim() || !description.trim())) {
      onNotify('Enter a title and description before saving the perk.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      if (isFormDirty) {
        const payload: Record<string, unknown> = {
          type,
          title: title.trim(),
          description: description.trim(),
          iconKey,
          reward: Number(reward),
          exp: Number(exp),
          dropCount: Number(dropCount),
          dropTableKey: Number(dropCount) > 0 ? dropTableKey : null,
          badgeKey: badgeKey || null,
          isGlobalSlot,
          eligibilityRules: minLevel > 1 ? { minLevel: Number(minLevel) } : {},
          expiresAt: expiresAtLocal ? new Date(expiresAtLocal).toISOString() : null,
        };

        if (!editingPerkId && slug.trim()) {
          payload.slug = slug.trim();
        }

        if (type === 'assignment' || type === 'milestone') {
          payload.criteria = criteriaList.map((c) => ({
            metric: c.metric,
            label: c.label.trim(),
            target: Number(c.target),
            unit: c.unit.trim(),
            scope: c.scope,
            ...(isArenaPerkMetric(c.metric) && c.requireCleanReplay ? { requireCleanReplay: true } : {}),
          }));
        } else if (type === 'loyalty') {
          payload.loyaltyConfig = {
            targetDays: Number(loyaltyConfig.targetDays),
            mode: loyaltyConfig.mode,
            label: loyaltyConfig.label.trim() || `${loyaltyConfig.targetDays}-Day Login Streak`,
          };
        } else if (type === 'simple') {
          payload.options = optionsList
            .filter((o) => o.label.trim())
            .map((o, idx) => ({
              id: o.id || `opt_${idx + 1}`,
              label: o.label.trim(),
              value: o.value.trim() || `opt_${idx + 1}`,
            }));
        }

        if (editingPerkId) {
          await dataService.updateAdminPerk(selectedPlatform, editingPerkId, payload);
        } else {
          await dataService.createAdminPerk(selectedPlatform, payload);
        }
      }

      if (hasPendingToggles) {
        await Promise.all(
          pendingToggleEntries.map(([perkId, patch]) =>
            dataService.updateAdminPerk(
              selectedPlatform,
              perkId,
              patch as Record<string, unknown>
            )
          )
        );
      }

      setPendingToggles({});
      if (isFormDirty) {
        setEditorOpen(false);
        resetForm('gift');
      }
      await onRefresh();
      onNotify(
        isFormDirty && hasPendingToggles
          ? 'Saved perk and card updates!'
          : isFormDirty
          ? editingPerkId
            ? 'Perk updated!'
            : 'Perk created!'
          : 'Perk toggles saved!',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save perk changes.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelAll = () => {
    setPendingToggles({});
    if (editorOpen) {
      setEditorOpen(false);
      resetForm('gift');
    }
  };

  const togglePerkField = (perk: AdminPerk, field: 'isActive' | 'isGlobalSlot') => {
    setPendingToggles((prev) => {
      const existing = prev[perk.id] ?? {};
      const currentVal = existing[field] !== undefined ? existing[field] : perk[field];
      const nextVal = !currentVal;
      const nextEntry = { ...existing, [field]: nextVal };
      if (nextVal === perk[field]) {
        delete nextEntry[field];
      }
      const next = { ...prev };
      if (Object.keys(nextEntry).length === 0) {
        delete next[perk.id];
      } else {
        next[perk.id] = nextEntry;
      }
      return next;
    });
  };

  const handleDeletePerk = async (perkId: string) => {
    try {
      await dataService.deleteAdminPerk(selectedPlatform, perkId);
      setConfirmDeleteId(null);
      if (editingPerkId === perkId) {
        setEditorOpen(false);
        resetForm('gift');
      }
      await onRefresh();
      onNotify('Perk deleted.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h3 className="text-sm font-extrabold uppercase text-[#00d4ff]">
            Perks, Milestones & Missions ({selectedPlatform.toUpperCase()})
          </h3>
          <p className="text-[0.65rem] text-gray-400">
            Configure instant gifts, daily polls, multi-goal assignments, long-term milestones, and login streaks.
          </p>
        </div>
        <button
          type="button"
          disabled={isFormDirty}
          onClick={openCreateForm}
          className="bg-[#eb008b] px-4 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center gap-1.5 hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Plus size={14} /> {editorOpen && !editingPerkId ? 'Close Form' : 'New Perk'}
        </button>
      </div>

      {editorOpen && (
        <NumericScopeProvider scope={perkScope}>
        <div
          key={editingPerkId ?? 'new'}
          ref={editorRef}
          className="glass-card-purple p-5 rounded-2xl border border-[#00d4ff]/30 space-y-5"
        >
          <div className="flex justify-between items-center border-b border-white/10 pb-3">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#00d4ff]">
                {editingPerkId ? 'Edit Perk Configuration' : 'Create New Perk'}
              </h4>
              <p className="text-[0.65rem] text-gray-400 mt-0.5">{PERK_TYPE_HELP[type]}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditorOpen(false);
                resetForm('gift');
              }}
              className="glass-card p-1.5 rounded-lg text-gray-400 hover:text-white"
            >
              <X size={14} />
            </button>
          </div>

          {/* Core Perk Identity & Rewards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                Perk Type
                <InfoHint
                  label="Perk Types"
                  text="Gift = instant claim; Simple = 1-click or quick poll; Assignment = tracked metrics starting when perk goes live; Milestone = lifetime achievements; Loyalty = daily login stamp card."
                />
              </label>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value as PerkType)}
                className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              >
                <option value="gift">Gift (Instant Claim)</option>
                <option value="simple">Simple / Daily Question</option>
                <option value="assignment">Assignment / Mission</option>
                <option value="milestone">Milestone (Long-Term Goal)</option>
                <option value="loyalty">Loyalty (Daily Check-In Streak)</option>
              </select>
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Perk Name</label>
              <input
                required
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Starter Bonus Gift (shown in Perks & Level Studio)"
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
              />
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Card Icon</label>
              <select
                value={iconKey}
                onChange={(e) => setIconKey(e.target.value as PerkIconKey)}
                className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              >
                {ICON_OPTIONS.map((ic) => (
                  <option key={ic.value} value={ic.value}>
                    {ic.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Description / Prompt</label>
              <input
                required
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe what the user gets or needs to complete..."
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
              />
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                Slug Identifier {editingPerkId ? '(Locked)' : '(Optional)'}
                <InfoHint
                  label="Perk Slug Identifier"
                  text="Unique stable key used by backend claims and Milestone Pass perk links. Auto-generated from title on creation and locked afterward."
                />
              </label>
              <input
                disabled={Boolean(editingPerkId)}
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="auto-generated if blank"
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none disabled:opacity-50"
              />
            </div>
          </div>

          {/* Clearly Labeled Numeric Economy Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="text-[0.6rem] uppercase font-bold text-[#00ff88] block mb-1">Reward Coins (P)</label>
              <NumericInput
                min={0}
                label="Reward Coins (P)"
                resetToken={`${editingPerkId ?? 'new'}-${perkResetTick}`}
                value={reward}
                onChangeValue={setReward}
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              />
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-[#00d4ff] block mb-1">Experience Bonus (XP)</label>
              <NumericInput
                min={0}
                label="Experience Bonus (XP)"
                resetToken={`${editingPerkId ?? 'new'}-${perkResetTick}`}
                value={exp}
                onChangeValue={setExp}
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              />
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                Min Eligible Level
                <InfoHint
                  label="Minimum Eligible Level"
                  text="Users below this account level see the perk as locked and cannot claim its reward until leveling up."
                />
              </label>
              <NumericInput
                min={1}
                max={100}
                label="Min Eligible Level"
                resetToken={`${editingPerkId ?? 'new'}-${perkResetTick}`}
                value={minLevel}
                onChangeValue={setMinLevel}
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
              />
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">
                Expires At (Optional)
              </label>
              <input
                type="datetime-local"
                value={expiresAtLocal}
                onChange={(e) => setExpiresAtLocal(e.target.value)}
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
              />
              <div className="flex flex-wrap gap-1 mt-1.5">
                {[
                  { label: 'No Expiry', hours: null },
                  { label: '+14h', hours: 14 },
                  { label: '+24h', hours: 24 },
                  { label: '+7d', hours: 168 },
                ].map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setExpiryPresetHours(p.hours)}
                    className="text-[0.55rem] px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-gray-300 font-bold uppercase"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Optional Mystery Chest & Badge Rewards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-black/25 border border-white/10">
            <div>
              <label className="text-[0.6rem] uppercase font-bold text-[#eb008b] flex items-center gap-1 mb-1">
                Mystery Chests Granted (0–5)
                <InfoHint
                  label="Perk Mystery Chests"
                  text="Optional sealed Mystery Chests awarded when the member claims this perk alongside or instead of P/XP (default: 0, safe range: 0–5)."
                />
              </label>
              <NumericInput
                min={0}
                max={5}
                label="Mystery Chests Granted"
                resetToken={`${editingPerkId ?? 'new'}-${perkResetTick}`}
                value={dropCount}
                onChangeValue={setDropCount}
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              />
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                Drop Table
                <InfoHint
                  label="Perk Chest Table"
                  text="Choose which configured Mystery Drop table rolls when the user opens a chest granted by this perk (configured under Social & Guardrails → Mystery Drops)."
                />
              </label>
              <select
                disabled={dropCount <= 0}
                value={dropTableKey}
                onChange={(e) => setDropTableKey(e.target.value)}
                className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-bold outline-none disabled:opacity-45"
              >
                {dropTableOptions.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label} ({t.key})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[0.6rem] uppercase font-bold text-[#00d4ff] flex items-center gap-1 mb-1">
                Profile Badge (Optional)
                <InfoHint
                  label="Perk Profile Badge"
                  text="Optional badge awarded to the member's public profile when they claim this perk. Create or edit badges in Social & Guardrails → Badge Catalog Manager."
                />
              </label>
              <select
                value={badgeKey}
                onChange={(e) => setBadgeKey(e.target.value)}
                className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              >
                <option value="">None</option>
                {badgeOptions.map((b) => (
                  <option key={b.badgeKey} value={b.badgeKey}>
                    {b.title} ({b.tier}){!b.isActive ? ' — Off' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* TYPE-SPECIFIC CONFIGURATION SECTIONS */}

          {(type === 'assignment' || type === 'milestone') && (
            <div className="glass-card p-4 rounded-xl border border-[#eb008b]/30 space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="text-xs font-extrabold uppercase text-[#eb008b] block">
                    {type === 'assignment' ? 'Assignment Requirements' : 'Milestone Targets'}
                  </span>
                  <span className="text-[0.6rem] text-gray-400">
                    All listed requirements must be met before claiming.
                    {arenaEnabled
                      ? ' Mix Survey & Arena goals for cross-loop missions — rewards always pay from the Perks pot.'
                      : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={addCriterionRow}
                  className="glass-card px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase text-[#00ff88] flex items-center gap-1"
                >
                  <Plus size={12} /> Add Requirement
                </button>
              </div>

              <div className="space-y-2">
                {criteriaList.map((crit, idx) => {
                  const isArena = isArenaPerkMetric(crit.metric);
                  const isMultiplier = crit.metric === 'arena_peak_multiplier';
                  const coreOptions = METRIC_OPTIONS.filter((m) => m.group === 'core');
                  const arenaOptions = METRIC_OPTIONS.filter((m) => m.group === 'arena');
                  const showArenaGroup = arenaEnabled || isArena;
                  return (
                    <div key={idx} className="bg-black/30 p-3 rounded-xl border border-white/5 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                        <div className="sm:col-span-3">
                          <label className="text-[0.55rem] uppercase font-bold text-gray-400 block mb-1">Tracked Metric</label>
                          <select
                            value={crit.metric}
                            onChange={(e) => updateCriterionRow(idx, { metric: e.target.value as PerkCriterionMetric })}
                            className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                          >
                            <optgroup label="Core & Survey Metrics">
                              {coreOptions.map((m) => (
                                <option key={m.value} value={m.value}>
                                  {m.label}
                                </option>
                              ))}
                            </optgroup>
                            {showArenaGroup && (
                              <optgroup label="Arena & Tile-Clearing Blitz">
                                {arenaOptions.map((m) => (
                                  <option key={m.value} value={m.value}>
                                    {m.label}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="text-[0.55rem] uppercase font-bold text-gray-400 block mb-1">Display Label</label>
                          <input
                            required
                            value={crit.label}
                            onChange={(e) => updateCriterionRow(idx, { label: e.target.value })}
                            placeholder="e.g. Earnings"
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="text-[0.55rem] uppercase font-bold text-gray-400 block mb-1">Target Value</label>
                          <NumericInput
                            min={isMultiplier ? 0.1 : 1}
                            max={crit.metric === 'arena_move_accuracy_pct' ? 100 : undefined}
                            integer={!isMultiplier}
                            label={crit.label ? `${crit.label} Target` : 'Requirement Target Value'}
                            resetToken={`${editingPerkId ?? 'new'}-${perkResetTick}-${crit.metric}`}
                            value={crit.target}
                            onChangeValue={(val) => updateCriterionRow(idx, { target: val })}
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-bold outline-none"
                          />
                        </div>

                        <div className="sm:col-span-1">
                          <label className="text-[0.55rem] uppercase font-bold text-gray-400 block mb-1">Unit</label>
                          <input
                            value={crit.unit}
                            onChange={(e) => updateCriterionRow(idx, { unit: e.target.value })}
                            placeholder="P / x"
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs outline-none"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label className="text-[0.55rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                            Counting Window
                            <InfoHint
                              label="Criterion Counting Window"
                              text="'Since Perk Starts' only counts progress earned after this perk was created; 'Account Lifetime' includes all historical user progress since signup."
                            />
                          </label>
                          <select
                            value={crit.scope}
                            onChange={(e) => updateCriterionRow(idx, { scope: e.target.value as PerkCriterionScope })}
                            className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                          >
                            <option value="since_perk_start">Since Perk Starts</option>
                            <option value="lifetime">Account Lifetime</option>
                          </select>
                        </div>

                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            disabled={criteriaList.length <= 1}
                            onClick={() => removeCriterionRow(idx)}
                            className="p-2 rounded-lg text-red-400 hover:bg-red-500/15 disabled:opacity-30"
                            title="Remove requirement"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {isArena && (
                        <label className="inline-flex items-center gap-2 text-[0.65rem] text-gray-300 cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={Boolean(crit.requireCleanReplay)}
                            onChange={(e) => updateCriterionRow(idx, { requireCleanReplay: e.target.checked })}
                            className="rounded border-white/20 bg-black/50 accent-[#00ff88]"
                          />
                          <ShieldCheck size={12} className={crit.requireCleanReplay ? 'text-[#00ff88]' : 'text-gray-500'} />
                          <span className="inline-flex items-center gap-1">
                            Fair Play Lock — count only clean replays (always excludes refunded, held, and voided entries)
                            <InfoHint
                              label="Fair Play Lock"
                              text="Requires Arena matches or Tile Blitz scores to pass replay verification cleanly with zero timing/integrity flags before counting toward this perk."
                            />
                          </span>
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {type === 'loyalty' && (
            <div className="glass-card p-4 rounded-xl border border-[#f3ba2f]/30 space-y-3">
              <div>
                <span className="text-xs font-extrabold uppercase text-[#f3ba2f] block">
                  Loyalty Check-In Configuration
                </span>
                <span className="text-[0.6rem] text-gray-400">
                  Users automatically earn a daily stamp when signing in or opening the dashboard.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">
                    Target Active Days (1–30)
                  </label>
                  <NumericInput
                    min={1}
                    max={30}
                    label="Target Active Days"
                    resetToken={`${editingPerkId ?? 'new'}-${perkResetTick}`}
                    value={loyaltyConfig.targetDays}
                    onChangeValue={(val) =>
                      setLoyaltyConfig((prev) => ({
                        ...prev,
                        targetDays: val,
                      }))
                    }
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold outline-none"
                  />
                </div>

                <div>
                  <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                    Streak Mode
                    <InfoHint
                      label="Loyalty Streak Mode"
                      text="'Consecutive Daily Streak' resets progress to 0 if a day is missed; 'Total Active Days' accumulates non-consecutive login days."
                    />
                  </label>
                  <select
                    value={loyaltyConfig.mode}
                    onChange={(e) =>
                      setLoyaltyConfig((prev) => ({
                        ...prev,
                        mode: e.target.value as LoyaltyConfig['mode'],
                      }))
                    }
                    className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
                  >
                    <option value="consecutive_streak">Consecutive Daily Streak</option>
                    <option value="total_active_days">Total Active Days</option>
                  </select>
                </div>

                <div>
                  <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Streak Label</label>
                  <input
                    value={loyaltyConfig.label}
                    onChange={(e) => setLoyaltyConfig((prev) => ({ ...prev, label: e.target.value }))}
                    placeholder="e.g. 7-Day Login Streak"
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {type === 'simple' && (
            <div className="glass-card p-4 rounded-xl border border-[#b500ff]/30 space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="text-xs font-extrabold uppercase text-[#b500ff] block">
                    Answer Choices (Optional)
                  </span>
                  <span className="text-[0.6rem] text-gray-400">
                    Add choices for a Daily Question poll, or remove all choices for a simple 1-click claim button.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={addOptionRow}
                  className="glass-card px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase text-[#00d4ff] flex items-center gap-1"
                >
                  <Plus size={12} /> Add Choice
                </button>
              </div>

              {optionsList.length === 0 ? (
                <p className="text-xs text-gray-400 italic">No options added — renders as a 1-click Claim button.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {optionsList.map((opt, idx) => (
                    <div key={opt.id || idx} className="flex items-center gap-2 bg-black/30 p-2.5 rounded-xl border border-white/5">
                      <div className="flex-grow grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[0.5rem] uppercase font-bold text-gray-500 block">Button Label</label>
                          <input
                            required
                            value={opt.label}
                            onChange={(e) => updateOptionRow(idx, e.target.value)}
                            placeholder="Choice label"
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs outline-none"
                          />
                        </div>
                        <div>
                          <label className="text-[0.5rem] uppercase font-bold text-gray-500 flex items-center gap-1">
                            Stored Value
                            <InfoHint
                              label="Stored Choice Key"
                              text="Normalized identifier saved in telemetry/claims when the user picks this button."
                            />
                          </label>
                          <input
                            required
                            value={opt.value}
                            onChange={(e) => updateOptionRow(idx, opt.label, e.target.value)}
                            placeholder="stored_key"
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs font-mono outline-none"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeOptionRow(idx)}
                        className="p-1.5 rounded-lg text-red-400 hover:bg-red-500/15 mt-3"
                        title="Remove choice"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Footer Placement Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
            <label className="text-xs flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isGlobalSlot}
                onChange={(e) => setIsGlobalSlot(e.target.checked)}
              />
              <span className="inline-flex items-center gap-1">
                <strong>Featured Global Slot</strong>{' '}
                <span className="text-gray-400">(Pin above main dashboard tabs)</span>
                <InfoHint
                  label="Featured Global Slot"
                  text="When checked, displays this perk in the highlighted banner across top member screens rather than only inside the Perks tab."
                />
              </span>
            </label>
          </div>
        </div>
        </NumericScopeProvider>
      )}

      {/* Existing Perks List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {perks.map((perk) => {
          const pending = pendingToggles[perk.id];
          const effectiveActive = pending?.isActive !== undefined ? pending.isActive : perk.isActive;
          const effectiveGlobalSlot =
            pending?.isGlobalSlot !== undefined ? pending.isGlobalSlot : perk.isGlobalSlot;
          const hasCardChanges = Boolean(pending);
          return (
          <div
            key={perk.id}
            className={`glass-card p-4 rounded-2xl flex flex-col justify-between gap-3 border ${
              hasCardChanges ? 'border-[#eb008b]/50' : 'border-white/5'
            }`}
          >
            <div>
              <div className="flex justify-between items-start gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="p-1.5 rounded-lg bg-[#b500ff]/20 text-[#b500ff]">
                    {renderIconBadge(perk.iconKey)}
                  </span>
                  <span className="text-[0.6rem] px-2 py-0.5 rounded bg-[#b500ff]/20 text-[#b500ff] font-extrabold uppercase">
                    {perk.type}
                  </span>
                  <span className="text-xs font-extrabold text-white uppercase">{perk.title}</span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={isFormDirty}
                    onClick={() => openEditForm(perk)}
                    className={`p-1.5 rounded-lg glass-card transition-colors ${
                      editorOpen && editingPerkId === perk.id
                        ? 'bg-[#00d4ff]/20 text-white border border-[#00d4ff]/50'
                        : 'text-[#00d4ff] hover:bg-[#00d4ff]/15'
                    } disabled:opacity-35 disabled:cursor-not-allowed`}
                    title={
                      isFormDirty
                        ? 'Save or discard unsaved perk edits first'
                        : editorOpen && editingPerkId === perk.id
                        ? 'Close editor'
                        : 'Edit perk'
                    }
                  >
                    <Edit3 size={13} />
                  </button>
                  {confirmDeleteId === perk.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDeletePerk(perk.id)}
                        className="px-2 py-1 rounded-lg bg-red-500 text-white text-[0.55rem] font-extrabold uppercase"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-1.5 py-1 rounded-lg bg-white/10 text-gray-300 text-[0.55rem] font-bold"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(perk.id)}
                      className="p-1.5 rounded-lg glass-card text-red-400 hover:bg-red-500/15"
                      title="Delete perk"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>

              <p className="text-xs text-gray-400 mt-1.5">{perk.description}</p>

              {/* Type-specific details summary */}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <span className="text-[0.6rem] px-2 py-0.5 rounded bg-[#00ff88]/15 text-[#00ff88] font-bold">
                  P{perk.reward.toLocaleString()} · {perk.exp} XP
                </span>
                {(perk.dropCount ?? 0) > 0 && (
                  <span className="text-[0.6rem] px-2 py-0.5 rounded bg-[#eb008b]/15 text-[#ff70c0] font-bold">
                    +{perk.dropCount}x Chest ({perk.dropTableKey || 'default'})
                  </span>
                )}
                {perk.badgeKey && (
                  <span className="text-[0.6rem] px-2 py-0.5 rounded bg-[#00d4ff]/15 text-[#00d4ff] font-bold">
                    Badge: {badgeOptions.find((b) => b.badgeKey === perk.badgeKey)?.title ?? perk.badgeKey}
                  </span>
                )}
                <span className="text-[0.6rem] px-2 py-0.5 rounded bg-white/5 text-gray-300 font-bold">
                  {perk.claimedCount} claimed
                </span>
                {perk.eligibilityRules?.minLevel && perk.eligibilityRules.minLevel > 1 && (
                  <span className="text-[0.6rem] px-2 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-bold">
                    Min Level {perk.eligibilityRules.minLevel}
                  </span>
                )}
                {perk.expiresAt && (
                  <span className="text-[0.6rem] px-2 py-0.5 rounded bg-red-500/15 text-red-300 font-bold">
                    Expires {new Date(perk.expiresAt).toLocaleString()}
                  </span>
                )}
              </div>

              {(perk.type === 'assignment' || perk.type === 'milestone') && perk.criteria.length > 0 && (
                <div className="mt-2 space-y-1">
                  {perk.criteria.map((c, i) => (
                    <div key={i} className="text-[0.65rem] text-gray-300 bg-black/30 px-2.5 py-1 rounded-lg flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <strong>{c.label}</strong> ({c.metric})
                        {isArenaPerkMetric(c.metric) && (
                          <span className="px-1.5 py-0.5 rounded bg-[#b500ff]/20 text-[#d88cff] text-[0.52rem] font-extrabold uppercase">
                            Arena
                          </span>
                        )}
                        {c.requireCleanReplay && (
                          <span className="px-1.5 py-0.5 rounded bg-[#00ff88]/15 text-[#00ff88] text-[0.52rem] font-extrabold uppercase">
                            Clean Only
                          </span>
                        )}
                      </span>
                      <span className="text-[#00d4ff] font-bold">
                        Target: {c.unit === 'P' ? `P${c.target}` : `${c.target} ${c.unit || ''}`.trim()} ·{' '}
                        {c.scope === 'since_perk_start' ? 'Since Start' : 'Lifetime'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {perk.type === 'loyalty' && perk.loyaltyConfig && (
                <div className="mt-2 text-[0.65rem] text-[#f3ba2f] bg-black/30 px-2.5 py-1 rounded-lg">
                  {perk.loyaltyConfig.targetDays} Days ·{' '}
                  {perk.loyaltyConfig.mode === 'consecutive_streak' ? 'Consecutive Streak' : 'Total Active Days'}
                </div>
              )}

              {perk.type === 'simple' && perk.options.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {perk.options.map((o) => (
                    <span key={o.id} className="text-[0.6rem] px-2 py-0.5 rounded bg-black/40 border border-white/10 text-gray-300">
                      {o.label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-between items-center pt-2 border-t border-white/5">
              <span className="text-[0.6rem] font-mono text-gray-500">
                slug: {perk.slug}
                {hasCardChanges && (
                  <span className="ml-2 text-[#eb008b] font-extrabold uppercase">· Unsaved</span>
                )}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => togglePerkField(perk, 'isActive')}
                  className={`px-2.5 py-1 rounded-lg text-[0.6rem] font-extrabold uppercase ${
                    effectiveActive ? 'bg-[#00ff88]/20 text-[#00ff88]' : 'bg-white/5 text-gray-500'
                  }`}
                >
                  {effectiveActive ? 'Active' : 'Disabled'}
                </button>
                <button
                  type="button"
                  onClick={() => togglePerkField(perk, 'isGlobalSlot')}
                  className={`px-2.5 py-1 rounded-lg text-[0.6rem] font-extrabold uppercase ${
                    effectiveGlobalSlot ? 'bg-[#eb008b]/20 text-[#eb008b]' : 'bg-white/5 text-gray-500'
                  }`}
                >
                  {effectiveGlobalSlot ? 'All Screens' : 'Perks Tab'}
                </button>
              </div>
            </div>
          </div>
          );
        })}
      </div>

      <FloatingSaveBar
        visible={hasUnsavedChanges}
        subtitle={`${selectedPlatform.toUpperCase()} ${
          isFormDirty
            ? editingPerkId
              ? 'Perk Edits'
              : 'New Perk Draft'
            : `${pendingToggleEntries.length} Perk Toggle${pendingToggleEntries.length === 1 ? '' : 's'}`
        }`}
        saveLabel={isFormDirty && !editingPerkId && !hasPendingToggles ? 'Create Perk' : 'Save Perks'}
        saving={submitting}
        onSave={handleSaveAll}
        onCancel={handleCancelAll}
      />
    </div>
  );
}
