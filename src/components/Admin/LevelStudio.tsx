import { useEffect, useMemo, useState } from 'react';
import { Award, ChevronDown, ChevronUp, Gift, Lock, Plus, Sliders, Trash2, TrendingUp, X } from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  AdminLevelsSnapshot,
  BadgeDefinition,
  LevelDefinition,
  LevelFeatureLockedMode,
  LevelRewardGrantMode,
  LevelRewardType,
} from '../../types';
import FloatingSaveBar from '../FloatingSaveBar';
import MobileTileDropdown from '../Common/MobileTileDropdown';
import InfoHint from './InfoHint';
import NumericInput, { NumericScopeProvider, useNumericValidationScope } from './NumericInput';

interface LevelStudioProps {
  selectedPlatform: string;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

type RateBonusKey = 'boostPctBonus' | 'referralPctBonus' | 'payoutMinDiscountPct';

const RATE_BONUS_OPTIONS: Array<{ key: RateBonusKey; label: string; max: number }> = [
  { key: 'boostPctBonus', label: 'Survey Boost (+%)', max: 100 },
  { key: 'referralPctBonus', label: 'Referral Commission (+%)', max: 50 },
  { key: 'payoutMinDiscountPct', label: 'Cashout Minimum Discount (-%)', max: 50 },
];

interface EditableLevel {
  id: string;
  levelNumber: number;
  title: string;
  xpRequiredOverride: number | null;
  featureUnlocks: Array<{
    featureKey: string;
    lockedMode: LevelFeatureLockedMode;
    label?: string;
  }>;
  rewards: Array<{
    id: string;
    type: LevelRewardType;
    amount: number;
    perkId?: string;
    dropTableKey?: string;
    badgeKey?: string;
    title: string;
    grantMode: LevelRewardGrantMode;
  }>;
  rateBonuses: {
    boostPctBonus?: number;
    referralPctBonus?: number;
    payoutMinDiscountPct?: number;
  };
}

function formatPerkType(type: string): string {
  switch (type) {
    case 'gift':
      return 'Gift';
    case 'simple':
      return 'Simple / Poll';
    case 'assignment':
      return 'Assignment';
    case 'milestone':
      return 'Milestone';
    case 'loyalty':
      return 'Loyalty';
    default:
      return type ? type.charAt(0).toUpperCase() + type.slice(1) : 'Perk';
  }
}

function cloneLevels(list: EditableLevel[]): EditableLevel[] {
  return JSON.parse(JSON.stringify(list)) as EditableLevel[];
}

function findInheritedTitle(
  levels: EditableLevel[],
  targetLevel: number,
  excludeId?: string
): { title: string; fromLevel: number } | null {
  let bestLevel = -1;
  let bestTitle = '';
  for (const lvl of levels) {
    if (excludeId && lvl.id === excludeId) continue;
    const trimmed = lvl.title?.trim();
    if (!trimmed) continue;
    if (lvl.levelNumber < targetLevel && lvl.levelNumber >= bestLevel) {
      bestLevel = lvl.levelNumber;
      bestTitle = trimmed;
    }
  }
  return bestLevel >= 0 ? { title: bestTitle, fromLevel: bestLevel } : null;
}

function computeThresholdsMap(
  baseXp: number,
  growth: number,
  levels: EditableLevel[],
  maxLvl = 12
): Map<number, number> {
  const byNum = new Map(levels.map((l) => [l.levelNumber, l]));
  const map = new Map<number, number>();
  map.set(1, 0);
  let prev = 0;
  const safeBase = Math.max(25, Math.trunc(baseXp || 250));
  const safeGrowth = Math.max(1, Math.min(3, Number(growth || 1.35)));
  for (let lvl = 2; lvl <= maxLvl; lvl += 1) {
    const step = Math.max(25, Math.round((safeBase * Math.pow(safeGrowth, lvl - 2)) / 25) * 25);
    const computed = prev + step;
    const override = byNum.get(lvl)?.xpRequiredOverride;
    const threshold =
      override !== null && override !== undefined && Number.isFinite(override)
        ? Math.max(prev + 25, Math.trunc(override))
        : computed;
    map.set(lvl, threshold);
    prev = threshold;
  }
  return map;
}

function serializeStudioState(
  config: { isEnabled: boolean; curveBaseXp: number; curveGrowthFactor: number },
  levels: EditableLevel[]
): string {
  const sorted = [...levels]
    .sort((a, b) => a.levelNumber - b.levelNumber)
    .map((l) => ({
      id: l.id,
      levelNumber: l.levelNumber,
      title: l.title,
      xpRequiredOverride: l.xpRequiredOverride ?? null,
      featureUnlocks: l.featureUnlocks,
      rewards: l.rewards,
      rateBonuses: {
        boostPctBonus: l.rateBonuses.boostPctBonus || 0,
        referralPctBonus: l.rateBonuses.referralPctBonus || 0,
        payoutMinDiscountPct: l.rateBonuses.payoutMinDiscountPct || 0,
      },
    }));
  return JSON.stringify({
    config: {
      isEnabled: config.isEnabled,
      curveBaseXp: Math.trunc(config.curveBaseXp || 250),
      curveGrowthFactor: Number((config.curveGrowthFactor || 1.35).toFixed(2)),
    },
    levels: sorted,
  });
}

function deriveBonusKeys(rateBonuses: EditableLevel['rateBonuses']): RateBonusKey[] {
  const keys: RateBonusKey[] = [];
  if ((rateBonuses.boostPctBonus ?? 0) > 0) keys.push('boostPctBonus');
  if ((rateBonuses.referralPctBonus ?? 0) > 0) keys.push('referralPctBonus');
  if ((rateBonuses.payoutMinDiscountPct ?? 0) > 0) keys.push('payoutMinDiscountPct');
  return keys;
}

export default function LevelStudio({ selectedPlatform, onNotify }: LevelStudioProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [isEnabled, setIsEnabled] = useState(true);
  const [curveBaseXp, setCurveBaseXp] = useState(250);
  const [curveGrowthFactor, setCurveGrowthFactor] = useState(1.35);
  const [levels, setLevels] = useState<EditableLevel[]>([]);
  const [selectedLevelId, setSelectedLevelId] = useState<string | null>(null);
  const [draftLevelNumbers, setDraftLevelNumbers] = useState<Record<string, string>>({});
  const [visibleBonusKeysByLevel, setVisibleBonusKeysByLevel] = useState<Record<string, RateBonusKey[]>>({});
  const [passiveCollapsedByLevel, setPassiveCollapsedByLevel] = useState<Record<string, boolean>>({});
  const levelScope = useNumericValidationScope();
  const [levelResetTick, setLevelResetTick] = useState(0);

  const [availableFeatures, setAvailableFeatures] = useState<string[]>([]);
  const [availablePerks, setAvailablePerks] = useState<AdminLevelsSnapshot['availablePerks']>([]);
  const [availableDropTables, setAvailableDropTables] = useState<
    Array<{ key: string; label: string; enabled: boolean }>
  >([{ key: 'default', label: 'Mystery Chest', enabled: true }]);
  const [availableBadges, setAvailableBadges] = useState<BadgeDefinition[]>([]);

  const [savedConfig, setSavedConfig] = useState({
    isEnabled: true,
    curveBaseXp: 250,
    curveGrowthFactor: 1.35,
  });
  const [savedLevels, setSavedLevels] = useState<EditableLevel[]>([]);

  const applySnapshot = (snap: AdminLevelsSnapshot) => {
    const cfg = {
      isEnabled: snap.config.isEnabled,
      curveBaseXp: snap.config.curveBaseXp,
      curveGrowthFactor: Number(snap.config.curveGrowthFactor.toFixed(2)),
    };
    const mapped: EditableLevel[] = snap.levels.map((l: LevelDefinition) => ({
      id: l.id,
      levelNumber: l.levelNumber,
      title: l.title,
      xpRequiredOverride: l.xpRequiredOverride ?? null,
      featureUnlocks: l.featureUnlocks ?? [],
      rewards: l.rewards ?? [],
      rateBonuses: l.rateBonuses ?? {},
    }));
    const bonusMap: Record<string, RateBonusKey[]> = {};
    for (const lvl of mapped) {
      bonusMap[lvl.id] = deriveBonusKeys(lvl.rateBonuses);
    }
    setIsEnabled(cfg.isEnabled);
    setCurveBaseXp(cfg.curveBaseXp);
    setCurveGrowthFactor(cfg.curveGrowthFactor);
    setLevels(cloneLevels(mapped));
    setSavedConfig(cfg);
    setSavedLevels(cloneLevels(mapped));
    setDraftLevelNumbers({});
    setVisibleBonusKeysByLevel(bonusMap);
    setAvailableFeatures(snap.availableFeatures ?? []);
    setAvailablePerks(snap.availablePerks ?? []);
    setAvailableDropTables(
      snap.availableDropTables && snap.availableDropTables.length > 0
        ? snap.availableDropTables
        : [{ key: 'default', label: 'Mystery Chest', enabled: true }]
    );
    setLevelResetTick((t) => t + 1);
  };

  const loadLevels = async () => {
    setLoading(true);
    setSelectedLevelId(null);
    try {
      const [snap, badgeRes] = await Promise.all([
        dataService.getAdminLevels(selectedPlatform),
        dataService.getAdminBadges(selectedPlatform).catch(() => ({ badges: [] })),
      ]);
      applySnapshot(snap);
      setAvailableBadges(badgeRes.badges);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load Level Studio config.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLevels();
  }, [selectedPlatform]);

  const sortedLevels = useMemo(
    () => [...levels].sort((a, b) => a.levelNumber - b.levelNumber),
    [levels]
  );

  const levelCountsByNum = useMemo(() => {
    const counts = new Map<number, EditableLevel[]>();
    for (const lvl of sortedLevels) {
      const list = counts.get(lvl.levelNumber) ?? [];
      list.push(lvl);
      counts.set(lvl.levelNumber, list);
    }
    return counts;
  }, [sortedLevels]);

  const levelsByNum = useMemo(() => {
    const map = new Map<number, EditableLevel>();
    for (const [num, list] of levelCountsByNum.entries()) {
      const preferred = list.find((item) => item.id === selectedLevelId) ?? list[0];
      if (preferred) map.set(num, preferred);
    }
    return map;
  }, [levelCountsByNum, selectedLevelId]);

  const canonicalLevelOneId = useMemo(
    () => savedLevels.find((l) => l.levelNumber === 1)?.id ?? sortedLevels.find((l) => l.levelNumber === 1)?.id ?? null,
    [savedLevels, sortedLevels]
  );

  const tileMaxLevel = useMemo(
    () =>
      Math.max(
        10,
        ...(levels.length > 0 ? levels.map((l) => Math.min(100, Math.max(1, l.levelNumber || 1))) : [10])
      ),
    [levels]
  );

  const thresholdsMap = useMemo(
    () => computeThresholdsMap(curveBaseXp, curveGrowthFactor, sortedLevels, Math.max(12, tileMaxLevel)),
    [curveBaseXp, curveGrowthFactor, sortedLevels, tileMaxLevel]
  );

  const selectedLevel = useMemo(
    () => (selectedLevelId ? levels.find((l) => l.id === selectedLevelId) ?? null : null),
    [levels, selectedLevelId]
  );

  const cumulativeBonusesAtSelected = useMemo(() => {
    if (!selectedLevel) {
      return { boostPctBonus: 0, referralPctBonus: 0, payoutMinDiscountPct: 0 };
    }
    let boost = 0;
    let referral = 0;
    let payoutDiscount = 0;
    for (const lvl of sortedLevels) {
      if (lvl.levelNumber <= selectedLevel.levelNumber) {
        boost += lvl.rateBonuses.boostPctBonus ?? 0;
        referral += lvl.rateBonuses.referralPctBonus ?? 0;
        payoutDiscount += lvl.rateBonuses.payoutMinDiscountPct ?? 0;
      }
    }
    return {
      boostPctBonus: Math.min(200, boost),
      referralPctBonus: Math.min(100, referral),
      payoutMinDiscountPct: Math.min(90, payoutDiscount),
    };
  }, [selectedLevel, sortedLevels]);

  const hasUnsavedChanges = useMemo(() => {
    if (loading) return false;
    if (levelScope.hasDirtyInvalid) return true;
    const hasPendingDraftChange = levels.some(
      (l) => l.id in draftLevelNumbers && draftLevelNumbers[l.id] !== String(l.levelNumber)
    );
    if (hasPendingDraftChange) return true;
    const currentSig = serializeStudioState({ isEnabled, curveBaseXp, curveGrowthFactor }, levels);
    const savedSig = serializeStudioState(savedConfig, savedLevels);
    return currentSig !== savedSig;
  }, [loading, levelScope.hasDirtyInvalid, isEnabled, curveBaseXp, curveGrowthFactor, levels, draftLevelNumbers, savedConfig, savedLevels]);

  const updateLevel = (levelId: string, updater: (prev: EditableLevel) => EditableLevel) => {
    setLevels((prev) => prev.map((l) => (l.id === levelId ? updater(l) : l)));
  };

  const createLevelAt = (targetNum: number) => {
    const newId = `lvl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setLevels((prev) => [
      ...prev,
      {
        id: newId,
        levelNumber: targetNum,
        title: '',
        xpRequiredOverride: null,
        featureUnlocks: [],
        rewards: [],
        rateBonuses: {},
      },
    ]);
    setVisibleBonusKeysByLevel((prev) => ({ ...prev, [newId]: [] }));
    setSelectedLevelId(newId);
  };

  const handleAddLevel = () => {
    const used = new Set(levels.map((l) => l.levelNumber));
    let nextNum = 1;
    while (used.has(nextNum) && nextNum <= 100) nextNum += 1;
    if (nextNum > 100) {
      onNotify('Maximum 100 levels supported.', 'error');
      return;
    }
    createLevelAt(nextNum);
  };

  const handleTileClick = (lvlNum: number) => {
    const matches = levelCountsByNum.get(lvlNum) ?? [];
    if (matches.length === 0) {
      createLevelAt(lvlNum);
      return;
    }
    const currentIdx = matches.findIndex((m) => m.id === selectedLevelId);
    if (currentIdx === -1) {
      setSelectedLevelId(matches[0].id);
    } else if (matches.length > 1 && currentIdx < matches.length - 1) {
      setSelectedLevelId(matches[currentIdx + 1].id);
    } else {
      setSelectedLevelId(null);
    }
  };

  const handleRemoveLevel = (levelId: string) => {
    if (levelId === canonicalLevelOneId) return;
    setLevels((prev) => prev.filter((l) => l.id !== levelId));
    setDraftLevelNumbers((prev) => {
      if (!(levelId in prev)) return prev;
      const next = { ...prev };
      delete next[levelId];
      return next;
    });
    setSelectedLevelId((prev) => (prev === levelId ? null : prev));
    setLevelResetTick((t) => t + 1);
  };

  const handleAddGate = (levelId: string) => {
    const defaultFeature = availableFeatures[0] ?? 'feature.chat';
    updateLevel(levelId, (lvl) => ({
      ...lvl,
      featureUnlocks: [
        ...lvl.featureUnlocks,
        { featureKey: defaultFeature, lockedMode: 'disabled', label: `Unlocks at Level ${lvl.levelNumber}` },
      ],
    }));
  };

  const handleAddReward = (levelId: string) => {
    updateLevel(levelId, (lvl) => ({
      ...lvl,
      rewards: [
        ...lvl.rewards,
        {
          id: `rw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'currency',
          amount: 200,
          title: `Level ${lvl.levelNumber} Reward`,
          grantMode: 'manual_claim',
        },
      ],
    }));
  };

  const handleAddRateBonus = (lvl: EditableLevel) => {
    const activeKeys = visibleBonusKeysByLevel[lvl.id] ?? deriveBonusKeys(lvl.rateBonuses);
    const nextOption = RATE_BONUS_OPTIONS.find((opt) => !activeKeys.includes(opt.key));
    if (!nextOption) {
      onNotify('All passive bonus types are already added on this level.', 'info');
      return;
    }
    setPassiveCollapsedByLevel((prev) => ({ ...prev, [lvl.id]: false }));
    setVisibleBonusKeysByLevel((prev) => ({
      ...prev,
      [lvl.id]: [...activeKeys, nextOption.key],
    }));
    updateLevel(lvl.id, (prev) => ({
      ...prev,
      rateBonuses: {
        ...prev.rateBonuses,
        [nextOption.key]: (prev.rateBonuses[nextOption.key] ?? 0) > 0 ? prev.rateBonuses[nextOption.key] : 5,
      },
    }));
  };

  const handleChangeRateBonusKey = (lvl: EditableLevel, oldKey: RateBonusKey, newKey: RateBonusKey) => {
    if (oldKey === newKey) return;
    const activeKeys = visibleBonusKeysByLevel[lvl.id] ?? deriveBonusKeys(lvl.rateBonuses);
    if (activeKeys.includes(newKey)) {
      onNotify('That passive bonus type is already configured on this level.', 'error');
      return;
    }
    const existingVal = lvl.rateBonuses[oldKey] ?? 5;
    setVisibleBonusKeysByLevel((prev) => ({
      ...prev,
      [lvl.id]: activeKeys.map((k) => (k === oldKey ? newKey : k)),
    }));
    updateLevel(lvl.id, (prev) => ({
      ...prev,
      rateBonuses: {
        ...prev.rateBonuses,
        [oldKey]: 0,
        [newKey]: existingVal,
      },
    }));
  };

  const handleRemoveRateBonus = (lvl: EditableLevel, keyToRemove: RateBonusKey) => {
    const activeKeys = visibleBonusKeysByLevel[lvl.id] ?? deriveBonusKeys(lvl.rateBonuses);
    setVisibleBonusKeysByLevel((prev) => ({
      ...prev,
      [lvl.id]: activeKeys.filter((k) => k !== keyToRemove),
    }));
    updateLevel(lvl.id, (prev) => ({
      ...prev,
      rateBonuses: {
        ...prev.rateBonuses,
        [keyToRemove]: 0,
      },
    }));
    setLevelResetTick((t) => t + 1);
  };

  const handleSave = async () => {
    if (!levelScope.validateOrNotify(onNotify)) {
      return;
    }
    // Resolve & validate level numbers + uniqueness strictly on Save
    const resolvedLevels: EditableLevel[] = [];
    for (const lvl of levels) {
      const rawDraft =
        lvl.id in draftLevelNumbers ? draftLevelNumbers[lvl.id].trim() : String(lvl.levelNumber);
      const parsedNum = rawDraft === '' ? NaN : Math.trunc(Number(rawDraft));
      if (!Number.isFinite(parsedNum) || parsedNum < 1 || parsedNum > 100) {
        setSelectedLevelId(lvl.id);
        onNotify(
          `Level "${lvl.title || lvl.levelNumber}" must have a level number between 1 and 100.`,
          'error'
        );
        return;
      }
      resolvedLevels.push({ ...lvl, levelNumber: parsedNum });
    }

    const seen = new Map<number, EditableLevel>();
    for (const lvl of resolvedLevels) {
      const existing = seen.get(lvl.levelNumber);
      if (existing) {
        setSelectedLevelId(lvl.id);
        onNotify(
          `Conflict: multiple entries use Level ${lvl.levelNumber}. Adjust or delete one before saving.`,
          'error'
        );
        return;
      }
      seen.set(lvl.levelNumber, lvl);
    }

    resolvedLevels.sort((a, b) => a.levelNumber - b.levelNumber);

    setSaving(true);
    try {
      const snap = await dataService.saveAdminLevels(selectedPlatform, {
        config: {
          isEnabled,
          curveBaseXp: Math.max(25, Math.trunc(curveBaseXp)),
          curveGrowthFactor: Math.max(1, Math.min(3, Number(curveGrowthFactor))),
        },
        levels: resolvedLevels,
      });
      applySnapshot(snap);
      onNotify(
        `Saved ${selectedPlatform.toUpperCase()} Level Studio${
          snap.usersRecomputed ? ` (${snap.usersRecomputed} user levels synced)` : ''
        }!`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save Level Studio.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setIsEnabled(savedConfig.isEnabled);
    setCurveBaseXp(savedConfig.curveBaseXp);
    setCurveGrowthFactor(savedConfig.curveGrowthFactor);
    const restored = cloneLevels(savedLevels);
    setLevels(restored);
    setDraftLevelNumbers({});
    const bonusMap: Record<string, RateBonusKey[]> = {};
    for (const lvl of restored) {
      bonusMap[lvl.id] = deriveBonusKeys(lvl.rateBonuses);
    }
    setVisibleBonusKeysByLevel(bonusMap);
    setLevelResetTick((t) => t + 1);
  };

  if (loading) {
    return (
      <div className="glass-card-purple rounded-2xl p-8 text-center text-xs font-extrabold uppercase tracking-widest text-[#00d4ff]">
        Loading Level Studio...
      </div>
    );
  }

  return (
    <NumericScopeProvider scope={levelScope}>
    <div className={`space-y-6 ${hasUnsavedChanges ? 'pb-24' : ''}`}>
      {/* Curve Settings */}
      <div className="glass-card-purple p-5 rounded-2xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold uppercase tracking-wider text-[#00d4ff] flex items-center gap-2">
              <TrendingUp size={17} />
              {selectedPlatform.toUpperCase()} XP Curve & Progression Engine
            </h2>
            <p className="text-xs text-gray-400 mt-0.5">
              Independent per-platform progression. Controls XP difficulty scaling, feature unlocks, passive bonuses, and
              Milestone Pass rewards.
            </p>
          </div>

          <label className="flex items-center gap-2.5 bg-black/40 border border-white/10 px-3.5 py-2 rounded-xl cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
              className="accent-[#00ff88]"
            />
            <span className="text-xs font-extrabold uppercase text-white inline-flex items-center gap-1">
              {isEnabled ? 'Progression Active' : 'Progression Paused'}
              <InfoHint
                label="Level Progression Engine"
                text="When paused, level bars, passive level rate bonuses, and Milestone Pass unlocks are suspended on this platform without deleting user XP."
              />
            </span>
          </label>
        </div>

        {/* Base XP + Merged Multiplier & Quick-Pick Presets */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-black/40 border border-white/10 rounded-xl p-3.5 space-y-1.5">
            <label className="text-[0.6rem] font-extrabold uppercase tracking-wider text-gray-400 flex items-center gap-1">
              Base XP (Level 1 &rarr; 2)
              <InfoHint
                label="Base XP Step"
                text="Cumulative XP needed to advance from Level 1 to Level 2. Every subsequent level multiplies this step by the Difficulty Multiplier below."
              />
            </label>
            <NumericInput
              min={25}
              max={100000}
              label="Base XP"
              resetToken={`${selectedPlatform}-${levelResetTick}`}
              value={curveBaseXp}
              onChangeValue={setCurveBaseXp}
              className="w-full bg-black/50 border border-white/15 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-white outline-none"
            />
            <p className="text-[0.6rem] text-gray-500">XP needed to cross from Level 1 to Level 2.</p>
          </div>

          <div className="lg:col-span-2 bg-black/40 border border-white/10 rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[0.6rem] font-extrabold uppercase tracking-wider text-gray-400 flex items-center gap-1">
                Difficulty Multiplier Per Level &amp; Curve Presets
                <InfoHint
                  label="Exponential Growth Factor"
                  text="Multiplies the XP step size on each higher level (1.0x = flat steps; 1.35x = balanced RPG curve). Rounded to nearest 25 XP."
                />
              </label>
              <span className="text-[0.6rem] text-gray-500 font-mono tabular-nums">
                Current: {curveGrowthFactor.toFixed(2)}x per level
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="sm:w-36 shrink-0">
                <NumericInput
                  min={1}
                  max={3}
                  integer={false}
                  label="Difficulty Multiplier"
                  resetToken={`${selectedPlatform}-${levelResetTick}`}
                  value={curveGrowthFactor}
                  onChangeValue={setCurveGrowthFactor}
                  className="w-full bg-black/50 border border-white/15 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-white outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1.5 flex-1">
                {[
                  { label: 'Flat 1.0x', mult: 1.0 },
                  { label: 'Gentle 1.2x', mult: 1.2 },
                  { label: 'Standard 1.35x', mult: 1.35 },
                  { label: 'Steep 1.6x', mult: 1.6 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setCurveGrowthFactor(preset.mult);
                      setLevelResetTick((t) => t + 1);
                    }}
                    className={`px-3 py-2 rounded-lg text-[0.65rem] font-extrabold uppercase border transition-colors min-h-[38px] ${
                      Math.abs(curveGrowthFactor - preset.mult) < 0.01
                        ? 'bg-[#00d4ff]/20 border-[#00d4ff] text-[#00d4ff]'
                        : 'bg-white/5 border-white/10 text-gray-300 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Milestone Pass Header + Interactive Tiles */}
        <div className="bg-black/35 border border-white/10 rounded-xl p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
                <Award size={16} className="text-[#eb008b]" />
                Milestone Pass Levels ({sortedLevels.length} configured)
              </h3>
              <p className="text-xs text-gray-400">
                Select any level tile to edit unlocks, rewards, or passive bonuses — or click an open tile to configure it.
              </p>
            </div>

            <button
              type="button"
              onClick={handleAddLevel}
              className="bg-[#eb008b] hover:bg-[#b500ff] text-white px-4 py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-colors min-h-[44px]"
            >
              <Plus size={14} /> Add Level
            </button>
          </div>

          {/* Mobile Level Tiles Large-Tile Dropdown */}
          <MobileTileDropdown
            label="Selected Level Tile"
            ariaLabel="Select milestone pass level"
            triggerClassName="bg-[#0d0d14] border-[#00d4ff]/50"
            chevronClassName="text-[#00d4ff]"
            triggerContent={
              (() => {
                const activeLvl = selectedLevelId
                  ? levels.find((l) => l.id === selectedLevelId) ?? null
                  : null;
                if (!activeLvl) {
                  return (
                    <div className="space-y-0.5">
                      <span className="text-xs font-extrabold text-white block">
                        Select a level to edit or configure
                      </span>
                      <span className="text-[0.65rem] text-gray-400 block tabular-nums">
                        {sortedLevels.length} configured · {tileMaxLevel} tiles available
                      </span>
                    </div>
                  );
                }
                const lvlNum = activeLvl.levelNumber;
                const matches = levelCountsByNum.get(lvlNum) ?? [];
                const hasDuplicate = matches.length > 1;
                const totalReq = thresholdsMap.get(lvlNum) ?? 0;
                const prevReq = lvlNum > 1 ? thresholdsMap.get(lvlNum - 1) ?? 0 : 0;
                const delta = lvlNum > 1 ? totalReq - prevReq : 0;
                const gateCount = activeLvl.featureUnlocks.length;
                const rewardCount = activeLvl.rewards.length;
                const bonusCount = deriveBonusKeys(activeLvl.rateBonuses).length;
                const parts: string[] = [];
                if (gateCount > 0) parts.push(`${gateCount} gate${gateCount > 1 ? 's' : ''}`);
                if (rewardCount > 0) parts.push(`${rewardCount} reward${rewardCount > 1 ? 's' : ''}`);
                if (bonusCount > 0) parts.push(`${bonusCount} bonus${bonusCount > 1 ? 'es' : ''}`);
                return (
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[0.65rem] font-extrabold uppercase ${hasDuplicate ? 'text-red-400' : 'text-[#00d4ff]'}`}>
                        LVL {lvlNum}
                      </span>
                      <span className="text-[0.6rem] font-bold uppercase text-gray-400 truncate">
                        {hasDuplicate ? `${matches.length} Conflicts` : activeLvl.title || `Tier ${lvlNum}`}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2 text-xs font-mono tabular-nums">
                      <span className="font-extrabold text-white">{totalReq.toLocaleString()} XP</span>
                      <span className="text-[0.62rem] text-gray-400">
                        {lvlNum === 1 ? 'Start' : `+${delta.toLocaleString()} XP`}
                      </span>
                    </div>
                    <span className={`text-[0.58rem] font-bold truncate block ${hasDuplicate ? 'text-red-400' : 'text-[#00ff88]'}`}>
                      {hasDuplicate
                        ? 'Resolve duplicate on save'
                        : parts.length > 0
                        ? parts.join(' · ')
                        : 'Tap to switch level'}
                    </span>
                  </div>
                );
              })()
            }
          >
            {(close) =>
              Array.from({ length: tileMaxLevel }, (_, idx) => idx + 1).map((lvlNum) => {
                const matches = levelCountsByNum.get(lvlNum) ?? [];
                const def = levelsByNum.get(lvlNum);
                const hasDuplicate = matches.length > 1;
                const totalReq = thresholdsMap.get(lvlNum) ?? 0;
                const prevReq = lvlNum > 1 ? thresholdsMap.get(lvlNum - 1) ?? 0 : 0;
                const delta = lvlNum > 1 ? totalReq - prevReq : 0;
                const isSelected = Boolean(selectedLevelId && matches.some((m) => m.id === selectedLevelId));
                const gateCount = def?.featureUnlocks.length ?? 0;
                const rewardCount = def?.rewards.length ?? 0;
                const bonusCount = def ? deriveBonusKeys(def.rateBonuses).length : 0;
                const itemSummaryParts: string[] = [];
                if (gateCount > 0) itemSummaryParts.push(`${gateCount} gate${gateCount > 1 ? 's' : ''}`);
                if (rewardCount > 0) itemSummaryParts.push(`${rewardCount} reward${rewardCount > 1 ? 's' : ''}`);
                if (bonusCount > 0) itemSummaryParts.push(`${bonusCount} bonus${bonusCount > 1 ? 'es' : ''}`);

                return (
                  <button
                    key={lvlNum}
                    type="button"
                    onClick={() => {
                      handleTileClick(lvlNum);
                      close();
                    }}
                    className={`w-full text-left rounded-xl px-3.5 py-3 border transition-all flex items-center justify-between gap-3 ${
                      hasDuplicate
                        ? 'bg-red-500/10 border-red-500/70 ring-1 ring-red-500/40'
                        : isSelected
                        ? 'bg-[#00d4ff]/15 border-[#00d4ff] ring-1 ring-[#00d4ff]/60'
                        : def
                        ? 'bg-[#0d0d14] border-white/15 hover:border-[#eb008b]/60'
                        : 'bg-black/30 border-dashed border-white/10 hover:border-white/30 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[0.62rem] font-extrabold uppercase shrink-0 ${
                            hasDuplicate
                              ? 'text-red-400'
                              : isSelected
                              ? 'text-[#00d4ff]'
                              : def
                              ? 'text-[#eb008b]'
                              : 'text-gray-500'
                          }`}
                        >
                          LVL {lvlNum}
                        </span>
                        <span className={`text-[0.6rem] font-bold uppercase truncate ${def && !def.title.trim() ? 'text-gray-500 italic' : 'text-gray-400'}`}>
                          {hasDuplicate
                            ? `${matches.length} Conflicts`
                            : def
                            ? def.title.trim() || findInheritedTitle(levels, lvlNum, def.id)?.title || 'Inherited'
                            : 'Unconfigured'}
                        </span>
                      </div>
                      <span
                        className={`text-[0.58rem] font-bold truncate block ${
                          hasDuplicate ? 'text-red-400' : 'text-[#00ff88]'
                        }`}
                      >
                        {hasDuplicate
                          ? 'Resolve duplicate on save'
                          : itemSummaryParts.length > 0
                          ? itemSummaryParts.join(' · ')
                          : def
                          ? 'Tap to edit'
                          : '+ Tap to configure'}
                      </span>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-xs font-extrabold font-mono tabular-nums text-white block">
                        {totalReq.toLocaleString()} XP
                      </span>
                      <span className="text-[0.58rem] font-mono tabular-nums text-gray-400 block">
                        {lvlNum === 1 ? 'Start' : `+${delta.toLocaleString()} XP`}
                      </span>
                    </div>
                  </button>
                );
              })
            }
          </MobileTileDropdown>

          {/* Desktop Level Tiles Grid */}
          <div className="hidden md:grid md:grid-cols-5 gap-2.5">
            {Array.from({ length: tileMaxLevel }, (_, idx) => idx + 1).map((lvlNum) => {
              const matches = levelCountsByNum.get(lvlNum) ?? [];
              const def = levelsByNum.get(lvlNum);
              const hasDuplicate = matches.length > 1;
              const totalReq = thresholdsMap.get(lvlNum) ?? 0;
              const prevReq = lvlNum > 1 ? thresholdsMap.get(lvlNum - 1) ?? 0 : 0;
              const delta = lvlNum > 1 ? totalReq - prevReq : 0;
              const isSelected = Boolean(selectedLevelId && matches.some((m) => m.id === selectedLevelId));
              const gateCount = def?.featureUnlocks.length ?? 0;
              const rewardCount = def?.rewards.length ?? 0;
              const bonusCount = def ? deriveBonusKeys(def.rateBonuses).length : 0;
              const itemSummaryParts: string[] = [];
              if (gateCount > 0) itemSummaryParts.push(`${gateCount} gate${gateCount > 1 ? 's' : ''}`);
              if (rewardCount > 0) itemSummaryParts.push(`${rewardCount} reward${rewardCount > 1 ? 's' : ''}`);
              if (bonusCount > 0) itemSummaryParts.push(`${bonusCount} bonus${bonusCount > 1 ? 'es' : ''}`);

              return (
                <button
                  key={lvlNum}
                  type="button"
                  onClick={() => handleTileClick(lvlNum)}
                  className={`text-left rounded-xl px-3 py-2.5 border transition-all min-h-[82px] flex flex-col justify-between ${
                    hasDuplicate
                      ? 'bg-red-500/10 border-red-500/70 ring-1 ring-red-500/40'
                      : isSelected
                      ? 'bg-[#00d4ff]/15 border-[#00d4ff] ring-1 ring-[#00d4ff]/60'
                      : def
                      ? 'bg-[#0d0d14] border-white/15 hover:border-[#eb008b]/60'
                      : 'bg-black/30 border-dashed border-white/10 hover:border-white/30 opacity-75 hover:opacity-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 w-full">
                    <span
                      className={`text-[0.6rem] font-extrabold uppercase ${
                        hasDuplicate
                          ? 'text-red-400'
                          : isSelected
                          ? 'text-[#00d4ff]'
                          : def
                          ? 'text-[#eb008b]'
                          : 'text-gray-500'
                      }`}
                    >
                      LVL {lvlNum}
                    </span>
                    <span className={`text-[0.55rem] font-bold uppercase truncate max-w-[90px] ${def && !def.title.trim() ? 'text-gray-500 italic' : 'text-gray-400'}`}>
                      {hasDuplicate
                        ? `${matches.length} Conflicts`
                        : def
                        ? def.title.trim() || findInheritedTitle(levels, lvlNum, def.id)?.title || 'Inherited'
                        : 'Unconfigured'}
                    </span>
                  </div>

                  <div>
                    <span className="text-xs font-extrabold font-mono tabular-nums text-white block">
                      {totalReq.toLocaleString()} XP
                    </span>
                    <span className="text-[0.58rem] font-mono tabular-nums text-gray-400 block">
                      {lvlNum === 1 ? 'Start' : `+${delta.toLocaleString()} XP`}
                    </span>
                  </div>

                  <span
                    className={`text-[0.55rem] font-bold truncate block ${
                      hasDuplicate ? 'text-red-400' : 'text-[#00ff88]'
                    }`}
                  >
                    {hasDuplicate
                      ? 'Resolve duplicate on save'
                      : itemSummaryParts.length > 0
                      ? itemSummaryParts.join(' · ')
                      : def
                      ? 'Click to edit'
                      : '+ Click to configure'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Selected Level Edit Card (only visible when a tile is clicked/selected) */}
      {selectedLevel && (() => {
        const isLockedLevelOne = selectedLevel.id === canonicalLevelOneId;
        const rawLevelInput =
          selectedLevel.id in draftLevelNumbers
            ? draftLevelNumbers[selectedLevel.id]
            : String(selectedLevel.levelNumber);
        const parsedDraftNum = rawLevelInput === '' ? NaN : Math.trunc(Number(rawLevelInput));
        const hasOutOfRange =
          rawLevelInput !== '' && (!Number.isFinite(parsedDraftNum) || parsedDraftNum < 1 || parsedDraftNum > 100);
        const hasDuplicateConflict =
          !isLockedLevelOne &&
          Number.isFinite(parsedDraftNum) &&
          levels.some((other) => other.id !== selectedLevel.id && other.levelNumber === parsedDraftNum);

        return (
        <div className="bg-[#0d0d14] border border-[#00d4ff]/40 rounded-2xl p-4 sm:p-5 space-y-4">
          {/* Level Header Row */}
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-white/10 pb-4">
            <div className="flex flex-wrap items-end gap-3 flex-1 min-w-0">
              <div className="w-24">
                <label className="text-[0.58rem] font-extrabold uppercase text-gray-400 block mb-1">Level</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  disabled={isLockedLevelOne}
                  value={rawLevelInput}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/\D+/g, '');
                    setDraftLevelNumbers((prev) => ({ ...prev, [selectedLevel.id]: raw }));
                    if (raw !== '') {
                      const parsed = Math.trunc(Number(raw));
                      if (Number.isFinite(parsed) && parsed > 0) {
                        updateLevel(selectedLevel.id, (prev) => ({ ...prev, levelNumber: parsed }));
                      }
                    }
                  }}
                  placeholder="2-100"
                  className={`w-full bg-black/50 border rounded-lg px-2.5 py-2 text-sm font-extrabold font-mono tabular-nums outline-none disabled:opacity-60 ${
                    hasDuplicateConflict || hasOutOfRange || rawLevelInput === ''
                      ? 'border-red-500/70 text-red-400'
                      : 'border-white/15 text-[#00d4ff]'
                  }`}
                />
              </div>

              {(() => {
                const inherited = findInheritedTitle(levels, selectedLevel.levelNumber, selectedLevel.id);
                const isOverriding = Boolean(selectedLevel.title.trim());
                return (
                  <div className="flex-1 min-w-[160px]">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[0.58rem] font-extrabold uppercase text-gray-400 flex items-center gap-1">
                        Tier / Rank Title
                        <InfoHint
                          label="Rank Title Inheritance"
                          text="Optional display rank shown on badges & profiles. Leaving it blank automatically inherits the nearest lower level's title."
                        />
                      </label>
                      {inherited && isOverriding && !isLockedLevelOne && (
                        <button
                          type="button"
                          onClick={() => updateLevel(selectedLevel.id, (prev) => ({ ...prev, title: '' }))}
                          className="text-[0.56rem] font-bold uppercase text-[#00d4ff] hover:underline"
                        >
                          Inherit “{inherited.title}”
                        </button>
                      )}
                    </div>
                    <input
                      value={selectedLevel.title}
                      maxLength={60}
                      onChange={(e) => updateLevel(selectedLevel.id, (prev) => ({ ...prev, title: e.target.value }))}
                      placeholder={
                        inherited
                          ? `${inherited.title} (inherited from LVL ${inherited.fromLevel})`
                          : 'e.g. Noob'
                      }
                      className="w-full bg-black/50 border border-white/15 rounded-lg px-3 py-2 text-sm font-semibold text-white placeholder:text-gray-500 outline-none"
                    />
                    {inherited && !isOverriding && (
                      <span className="text-[0.58rem] text-gray-400 mt-1 block">
                        Inherits <strong className="text-gray-200">{inherited.title}</strong> from Level {inherited.fromLevel} — type above to override.
                      </span>
                    )}
                  </div>
                );
              })()}

              <div className="w-48">
                <label className="text-[0.58rem] font-extrabold uppercase text-gray-400 flex items-center gap-1 mb-1">
                  {isLockedLevelOne
                    ? 'XP Required (Fixed)'
                    : `Custom XP (Curve: ${(thresholdsMap.get(selectedLevel.levelNumber) ?? 0).toLocaleString()})`}
                  {!isLockedLevelOne && (
                    <InfoHint
                      label="Custom XP Threshold"
                      text="Overrides the formula's total cumulative XP requirement for this specific level. Must stay at least +25 XP above the previous level."
                    />
                  )}
                </label>
                <NumericInput
                  allowEmpty={true}
                  min={25}
                  max={10000000}
                  label={`Level ${selectedLevel.levelNumber} Custom XP`}
                  resetToken={`${selectedPlatform}-${selectedLevel.id}-${levelResetTick}`}
                  disabled={isLockedLevelOne}
                  value={isLockedLevelOne ? 0 : selectedLevel.xpRequiredOverride}
                  onEmpty={() =>
                    updateLevel(selectedLevel.id, (prev) => ({
                      ...prev,
                      xpRequiredOverride: null,
                    }))
                  }
                  onChangeValue={(val) =>
                    updateLevel(selectedLevel.id, (prev) => ({
                      ...prev,
                      xpRequiredOverride: val,
                    }))
                  }
                  placeholder={
                    isLockedLevelOne
                      ? '0'
                      : `Auto (${thresholdsMap.get(selectedLevel.levelNumber) ?? 0})`
                  }
                  className="w-full bg-black/50 border border-white/15 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-white outline-none disabled:opacity-50"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!isLockedLevelOne && (
                <button
                  type="button"
                  onClick={() => handleRemoveLevel(selectedLevel.id)}
                  className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 transition-colors min-h-[40px]"
                  title={`Delete Level ${selectedLevel.levelNumber}`}
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedLevelId(null)}
                className="p-2.5 rounded-xl bg-white/5 border border-white/10 text-gray-300 hover:text-white transition-colors min-h-[40px]"
                title="Close Level Editor"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {(hasDuplicateConflict || hasOutOfRange || rawLevelInput === '') && (
            <p className="text-xs font-bold text-red-400">
              {rawLevelInput === ''
                ? 'Enter a valid level number (2–100) or delete this entry before saving.'
                : hasOutOfRange
                ? 'Level number must be between 1 and 100 when saving.'
                : `Level ${parsedDraftNum} conflicts with another configured level — adjust or delete one before saving.`}
            </p>
          )}

          {/* Unlocks, Rewards, and Passive Rate Bonuses Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* 1. Feature Unlocks */}
            <div className="bg-black/35 border border-white/10 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[0.65rem] font-extrabold uppercase tracking-wider text-[#00d4ff] flex items-center gap-1.5">
                  <Lock size={12} /> Feature Unlocks
                  <InfoHint
                    label="Level-Gated Feature Unlocks"
                    text="Locks selected features until the user reaches this level. Disabled Overlay shows a teaser lock prompt; Hidden conceals the feature completely."
                  />
                </span>
                <button
                  type="button"
                  onClick={() => handleAddGate(selectedLevel.id)}
                  className="text-[0.6rem] font-extrabold uppercase text-[#00d4ff] hover:underline flex items-center gap-1"
                >
                  <Plus size={11} /> Add Gate
                </button>
              </div>

              {selectedLevel.featureUnlocks.length === 0 ? (
                <p className="text-[0.68rem] text-gray-500">No feature gates unlocked at this level.</p>
              ) : (
                <div className="space-y-2">
                  {selectedLevel.featureUnlocks.map((gate, gIdx) => (
                    <div key={`${selectedLevel.id}-g-${gIdx}`} className="bg-black/50 border border-white/10 rounded-lg p-2.5 space-y-2">
                      <div className="flex items-center gap-1.5">
                        <select
                          value={gate.featureKey}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateLevel(selectedLevel.id, (prev) => ({
                              ...prev,
                              featureUnlocks: prev.featureUnlocks.map((item, idx) =>
                                idx === gIdx ? { ...item, featureKey: val } : item
                              ),
                            }));
                          }}
                          className="flex-1 min-w-0 bg-black/70 border border-white/15 rounded px-2 py-1.5 text-xs font-mono text-white outline-none"
                        >
                          {Array.from(new Set([...availableFeatures, gate.featureKey])).map((fk) => (
                            <option key={fk} value={fk}>
                              {fk}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            updateLevel(selectedLevel.id, (prev) => ({
                              ...prev,
                              featureUnlocks: prev.featureUnlocks.filter((_, idx) => idx !== gIdx),
                            }))
                          }
                          className="p-1.5 rounded bg-white/5 text-gray-400 hover:text-red-400"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <select
                          value={gate.lockedMode}
                          onChange={(e) => {
                            const mode = e.target.value === 'hidden' ? 'hidden' : 'disabled';
                            updateLevel(selectedLevel.id, (prev) => ({
                              ...prev,
                              featureUnlocks: prev.featureUnlocks.map((item, idx) =>
                                idx === gIdx ? { ...item, lockedMode: mode } : item
                              ),
                            }));
                          }}
                          className="bg-black/70 border border-white/15 rounded px-2 py-1 text-[0.65rem] font-bold text-gray-200 outline-none"
                        >
                          <option value="disabled">Before L{selectedLevel.levelNumber}: Disabled Overlay</option>
                          <option value="hidden">Before L{selectedLevel.levelNumber}: Hidden</option>
                        </select>

                        <input
                          value={gate.label ?? ''}
                          onChange={(e) => {
                            const label = e.target.value;
                            updateLevel(selectedLevel.id, (prev) => ({
                              ...prev,
                              featureUnlocks: prev.featureUnlocks.map((item, idx) =>
                                idx === gIdx ? { ...item, label } : item
                              ),
                            }));
                          }}
                          placeholder={`Unlocks at Level ${selectedLevel.levelNumber}`}
                          className="bg-black/50 border border-white/10 rounded px-2 py-1 text-[0.65rem] text-white outline-none"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 2. Milestone Pass Rewards */}
            <div className="bg-black/35 border border-white/10 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[0.65rem] font-extrabold uppercase tracking-wider text-[#eb008b] flex items-center gap-1.5">
                  <Gift size={12} /> Rewards
                  <InfoHint
                    label="Milestone Level Rewards"
                    text="Pays P, bonus XP, or grants a Linked Perk upon reaching this level. Manual Claim lets users claim from Milestone Pass; Auto-Grant credits automatically on level-up."
                  />
                </span>
                <button
                  type="button"
                  onClick={() => handleAddReward(selectedLevel.id)}
                  className="text-[0.6rem] font-extrabold uppercase text-[#eb008b] hover:underline flex items-center gap-1"
                >
                  <Plus size={11} /> Add Reward
                </button>
              </div>

              {selectedLevel.rewards.length === 0 ? (
                <p className="text-[0.68rem] text-gray-500">No rewards attached to this level.</p>
              ) : (
                <div className="space-y-2">
                  {selectedLevel.rewards.map((rw, rIdx) => (
                    <div key={rw.id} className="bg-black/50 border border-white/10 rounded-lg p-2.5 space-y-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          value={rw.title}
                          onChange={(e) => {
                            const title = e.target.value;
                            updateLevel(selectedLevel.id, (prev) => ({
                              ...prev,
                              rewards: prev.rewards.map((item, idx) =>
                                idx === rIdx ? { ...item, title } : item
                              ),
                            }));
                          }}
                          placeholder="Reward title"
                          className="flex-1 min-w-0 bg-black/50 border border-white/10 rounded px-2 py-1 text-xs font-semibold text-white outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateLevel(selectedLevel.id, (prev) => ({
                              ...prev,
                              rewards: prev.rewards.filter((_, idx) => idx !== rIdx),
                            }))
                          }
                          className="p-1.5 rounded bg-white/5 text-gray-400 hover:text-red-400"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={rw.type}
                          onChange={(e) => {
                            const rType = e.target.value as LevelRewardType;
                            updateLevel(selectedLevel.id, (prev) => ({
                              ...prev,
                              rewards: prev.rewards.map((item, idx) =>
                                idx === rIdx
                                  ? {
                                      ...item,
                                      type: rType,
                                      perkId: rType === 'perk' ? item.perkId ?? availablePerks[0]?.id : undefined,
                                      dropTableKey:
                                        rType === 'drop'
                                          ? item.dropTableKey ?? availableDropTables[0]?.key ?? 'default'
                                          : undefined,
                                      badgeKey:
                                        rType === 'badge'
                                          ? item.badgeKey ?? availableBadges.find((b) => b.isActive)?.badgeKey
                                          : undefined,
                                      amount: rType === 'badge' ? 1 : item.amount,
                                    }
                                  : item
                              ),
                            }));
                          }}
                          className="bg-black/70 border border-white/15 rounded px-2 py-1 text-[0.65rem] font-bold text-white outline-none"
                        >
                          <option value="currency">Reward Points (P)</option>
                          <option value="xp">Bonus XP</option>
                          <option value="perk">Linked Perk</option>
                          <option value="drop">Mystery Chest (Drop)</option>
                          <option value="badge">Profile Badge</option>
                        </select>

                        {rw.type === 'perk' ? (
                          <select
                            value={rw.perkId ?? ''}
                            onChange={(e) => {
                              const perkId = e.target.value;
                              const found = availablePerks.find((p) => p.id === perkId);
                              updateLevel(selectedLevel.id, (prev) => ({
                                ...prev,
                                rewards: prev.rewards.map((item, idx) =>
                                  idx === rIdx
                                    ? {
                                        ...item,
                                        perkId,
                                        title: found ? found.title : item.title,
                                      }
                                    : item
                                ),
                              }));
                            }}
                            className="bg-black/70 border border-white/15 rounded px-2 py-1 text-[0.65rem] text-white outline-none"
                          >
                            <option value="">Select Perk...</option>
                            {availablePerks.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.title} ({formatPerkType(p.type)}) — P{p.reward}
                                {p.exp > 0 ? ` · ${p.exp} XP` : ''}
                              </option>
                            ))}
                          </select>
                        ) : rw.type === 'badge' ? (
                          <select
                            value={rw.badgeKey ?? ''}
                            onChange={(e) => {
                              const nextKey = e.target.value;
                              const found = availableBadges.find((b) => b.badgeKey === nextKey);
                              updateLevel(selectedLevel.id, (prev) => ({
                                ...prev,
                                rewards: prev.rewards.map((item, idx) =>
                                  idx === rIdx
                                    ? {
                                        ...item,
                                        badgeKey: nextKey || undefined,
                                        amount: 1,
                                        title: found ? found.title : item.title,
                                      }
                                    : item
                                ),
                              }));
                            }}
                            className="bg-black/70 border border-[#eb008b]/40 rounded px-2 py-1 text-[0.65rem] text-white outline-none"
                          >
                            <option value="">Select Badge...</option>
                            {availableBadges.map((b) => (
                              <option key={b.badgeKey} value={b.badgeKey}>
                                {b.title} ({b.tier}){!b.isActive ? ' — Off' : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <NumericInput
                            min={rw.type === 'drop' ? 1 : 0}
                            label={
                              rw.type === 'xp'
                                ? 'Reward XP Amount'
                                : rw.type === 'drop'
                                  ? 'Mystery Chest Count (1–5)'
                                  : 'Reward Coins (P)'
                            }
                            resetToken={`${selectedPlatform}-${selectedLevel.id}-${rw.id}-${levelResetTick}`}
                            value={rw.type === 'drop' ? Math.max(1, Math.min(5, rw.amount || 1)) : rw.amount}
                            onChangeValue={(amount) => {
                              updateLevel(selectedLevel.id, (prev) => ({
                                ...prev,
                                rewards: prev.rewards.map((item, idx) =>
                                  idx === rIdx
                                    ? {
                                        ...item,
                                        amount: rw.type === 'drop' ? Math.max(1, Math.min(5, amount || 1)) : amount,
                                      }
                                    : item
                                ),
                              }));
                            }}
                            placeholder={
                              rw.type === 'xp' ? 'XP amount' : rw.type === 'drop' ? 'Chests (1–5)' : 'P amount'
                            }
                            className="bg-black/50 border border-white/10 rounded px-2 py-1 text-xs font-mono tabular-nums text-white outline-none"
                          />
                        )}
                      </div>

                      {rw.type === 'badge' && (
                        <p className="text-[0.6rem] text-gray-400 inline-flex items-center gap-1">
                          <span>Manage badges in Social &amp; Guardrails → Badge Catalog Manager.</span>
                          <InfoHint
                            label="Level Profile Badge info"
                            text="Awards the selected badge directly to the member's public profile when this level reward is granted or claimed. Suppressed badges remain hidden."
                          />
                        </p>
                      )}
                      {rw.type === 'perk' && (
                        <p className="text-[0.6rem] text-gray-400">
                          Linked perks come from Perks &amp; Missions and credit that perk&apos;s P &amp; XP payout.
                        </p>
                      )}
                      {rw.type === 'drop' && (
                        <div className="space-y-1.5">
                          <label className="block">
                            <span className="text-[0.58rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                              <span>Chest / Drop Table</span>
                              <InfoHint
                                label="Level Drop Table info"
                                text="Choose which configured drop table chest to issue at this level (e.g., Mystery Chest, Points Crate, or XP Capsule). Edit tables in Social & Guardrails → Mystery / Chance Reward Drops."
                              />
                            </span>
                            <select
                              value={rw.dropTableKey ?? 'default'}
                              onChange={(e) => {
                                const nextKey = e.target.value;
                                const found = availableDropTables.find((t) => t.key === nextKey);
                                updateLevel(selectedLevel.id, (prev) => ({
                                  ...prev,
                                  rewards: prev.rewards.map((item, idx) =>
                                    idx === rIdx
                                      ? {
                                          ...item,
                                          dropTableKey: nextKey,
                                          title:
                                            found && (!item.title || item.title === 'Mystery Chest' || availableDropTables.some((t) => t.label === item.title))
                                              ? found.label
                                              : item.title,
                                        }
                                      : item
                                  ),
                                }));
                              }}
                              className="w-full bg-black/70 border border-white/15 rounded px-2 py-1 text-[0.65rem] text-white outline-none"
                            >
                              {availableDropTables.map((t) => (
                                <option key={t.key} value={t.key}>
                                  {t.label} ({t.key}){!t.enabled ? ' — Off' : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                          <p className="text-[0.6rem] text-[#eb008b]">
                            Grants 1–5 sealed chests from the selected drop table (configured in Social &amp; Guardrails).
                          </p>
                        </div>
                      )}

                      <select
                        value={rw.grantMode}
                        onChange={(e) => {
                          const grantMode =
                            e.target.value === 'auto_grant' ? 'auto_grant' : 'manual_claim';
                          updateLevel(selectedLevel.id, (prev) => ({
                            ...prev,
                            rewards: prev.rewards.map((item, idx) =>
                              idx === rIdx ? { ...item, grantMode } : item
                            ),
                          }));
                        }}
                        className="w-full bg-black/70 border border-white/15 rounded px-2 py-1 text-[0.65rem] font-bold text-[#00ff88] outline-none"
                      >
                        <option value="manual_claim">Claim Mode: Manual Claim (Milestone Pass)</option>
                        <option value="auto_grant">Claim Mode: Auto-Grant on Level Up</option>
                      </select>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 3. Passive Rate Bonuses (Collapsible + List CRUD) */}
            {(() => {
              const activeKeys =
                visibleBonusKeysByLevel[selectedLevel.id] ?? deriveBonusKeys(selectedLevel.rateBonuses);
              const isCollapsed = Boolean(passiveCollapsedByLevel[selectedLevel.id]);
              return (
                <div className="bg-black/35 border border-white/10 rounded-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setPassiveCollapsedByLevel((prev) => ({
                            ...prev,
                            [selectedLevel.id]: !isCollapsed,
                          }))
                        }
                        className="text-[0.65rem] font-extrabold uppercase tracking-wider text-[#00ff88] flex items-center gap-1.5 text-left"
                      >
                        <Sliders size={12} /> Passive Rate Bonuses
                        {activeKeys.length > 0 && (
                          <span className="text-[0.58rem] text-gray-400 font-mono">({activeKeys.length})</span>
                        )}
                        {isCollapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                      </button>
                      <InfoHint
                        label="Cumulative Passive Bonuses"
                        text="Permanent rate bonuses unlocked at this level that stack across levels (up to platform Social Guardrail ceilings). Min Cashout Discount lowers the P threshold required to withdraw."
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAddRateBonus(selectedLevel)}
                      className="text-[0.6rem] font-extrabold uppercase text-[#00ff88] hover:underline flex items-center gap-1"
                    >
                      <Plus size={11} /> Add Bonus
                    </button>
                  </div>

                  {!isCollapsed && (
                    <>
                      {activeKeys.length === 0 ? (
                        <p className="text-[0.68rem] text-gray-500">No passive rate bonuses on this level.</p>
                      ) : (
                        <div className="space-y-2">
                          {activeKeys.map((bonusKey) => {
                            const meta =
                              RATE_BONUS_OPTIONS.find((o) => o.key === bonusKey) ?? RATE_BONUS_OPTIONS[0];
                            const val = selectedLevel.rateBonuses[bonusKey] ?? 0;
                            return (
                              <div
                                key={`${selectedLevel.id}-rb-${bonusKey}`}
                                className="bg-black/50 border border-white/10 rounded-lg p-2.5 flex items-center gap-1.5"
                              >
                                <select
                                  value={bonusKey}
                                  onChange={(e) =>
                                    handleChangeRateBonusKey(
                                      selectedLevel,
                                      bonusKey,
                                      e.target.value as RateBonusKey
                                    )
                                  }
                                  className="flex-1 min-w-0 bg-black/70 border border-white/15 rounded px-2 py-1 text-[0.68rem] font-bold text-white outline-none"
                                >
                                  {RATE_BONUS_OPTIONS.map((opt) => (
                                    <option
                                      key={opt.key}
                                      value={opt.key}
                                      disabled={opt.key !== bonusKey && activeKeys.includes(opt.key)}
                                    >
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>

                                <div className="flex items-center gap-1 w-20 shrink-0">
                                  <NumericInput
                                    min={0}
                                    max={meta.max}
                                    label={meta.label}
                                    resetToken={`${selectedPlatform}-${selectedLevel.id}-${bonusKey}-${levelResetTick}`}
                                    value={val}
                                    onChangeValue={(nextVal) => {
                                      updateLevel(selectedLevel.id, (prev) => ({
                                        ...prev,
                                        rateBonuses: { ...prev.rateBonuses, [bonusKey]: nextVal },
                                      }));
                                    }}
                                    className="w-full bg-black/60 border border-white/15 rounded px-2 py-1 text-xs font-mono tabular-nums text-white outline-none"
                                  />
                                  <span className="text-xs font-bold text-gray-400">%</span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleRemoveRateBonus(selectedLevel, bonusKey)}
                                  className="p-1.5 rounded bg-white/5 text-gray-400 hover:text-red-400"
                                  title="Remove bonus"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <p className="text-[0.6rem] text-gray-400 border-t border-white/5 pt-2">
                        Bonuses stack across unlocked levels. Total by Level {selectedLevel.levelNumber}:{' '}
                        <span className="text-[#00ff88] font-mono tabular-nums">
                          +{cumulativeBonusesAtSelected.boostPctBonus}% Boost · +
                          {cumulativeBonusesAtSelected.referralPctBonus}% Ref · -
                          {cumulativeBonusesAtSelected.payoutMinDiscountPct}% Min Cashout
                        </span>
                      </p>
                    </>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
        );
      })()}

      <FloatingSaveBar
        visible={hasUnsavedChanges}
        subtitle={`${selectedPlatform.toUpperCase()} Level Studio (${sortedLevels.length} levels)`}
        saveLabel="Save Level Studio"
        saving={saving}
        onSave={handleSave}
        onCancel={handleCancel}
      />
    </div>
    </NumericScopeProvider>
  );
}
