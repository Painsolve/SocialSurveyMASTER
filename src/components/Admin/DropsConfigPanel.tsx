import { useEffect, useState } from 'react';
import { AlertTriangle, Copy, Gift, Layers, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  DropAuditLogEntry,
  DropFloorFallbackMode,
  DropRarity,
  DropRewardItem,
  DropRewardType,
  DropTableDefinition,
  DropTableEntry,
  SocialDropsConfig,
} from '../../types';
import InfoHint from './InfoHint';

interface DropsConfigPanelProps {
  isGlobalScope: boolean;
  selectedPlatform: string;
  overridden: boolean;
  drops: SocialDropsConfig;
  onToggleOverride: () => void;
  onPatch: (patch: Partial<SocialDropsConfig>) => void;
}

const REWARD_TYPE_OPTIONS: Array<{ value: DropRewardType; label: string; valueLabel: string }> = [
  { value: 'bonus_p', label: 'Bonus Points (P)', valueLabel: 'P' },
  { value: 'bonus_xp', label: 'Bonus XP', valueLabel: 'XP' },
  { value: 'boost_24h', label: 'Timed Survey Boost', valueLabel: '%' },
  { value: 'fee_free_payout_voucher', label: 'Fee-Free Voucher', valueLabel: 'Qty' },
  { value: 'streak_shield', label: 'Streak Shield', valueLabel: 'Qty' },
  { value: 'arena_ticket', label: 'Arena Ticket (P)', valueLabel: 'P Val' },
];

const RARITY_OPTIONS: Array<{ value: DropRarity; label: string }> = [
  { value: 'common', label: 'Common' },
  { value: 'uncommon', label: 'Uncommon' },
  { value: 'rare', label: 'Rare' },
  { value: 'epic', label: 'Epic' },
];

function parseIntClamped(raw: string, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function getEffectiveTables(drops: SocialDropsConfig): DropTableDefinition[] {
  if (Array.isArray(drops.tables) && drops.tables.length > 0) {
    return drops.tables;
  }
  return [
    {
      key: 'default',
      label: 'Mystery Chest',
      description: 'Balanced mix of bonus points, XP, boosts, and rare items.',
      enabled: true,
      entries: drops.entries,
    },
  ];
}

function slugifyKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 48);
}

export default function DropsConfigPanel({
  isGlobalScope,
  selectedPlatform,
  overridden,
  drops,
  onToggleOverride,
  onPatch,
}: DropsConfigPanelProps) {
  const auditPlatform = isGlobalScope ? 'ss' : selectedPlatform;
  const tables = getEffectiveTables(drops);
  const [selectedTableKey, setSelectedTableKey] = useState<string>(tables[0]?.key ?? 'default');

  useEffect(() => {
    if (!tables.some((t) => t.key === selectedTableKey)) {
      setSelectedTableKey(tables[0]?.key ?? 'default');
    }
  }, [tables, selectedTableKey]);

  const activeTable = tables.find((t) => t.key === selectedTableKey) ?? tables[0];

  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditData, setAuditData] = useState<{
    poolKey: 'perks' | 'reserve';
    poolBalanceP: number;
    poolFloorP: number;
    pausedBelowFloor: boolean;
    recentBreachCount: number;
    logs: DropAuditLogEntry[];
  } | null>(null);

  const [grantUser, setGrantUser] = useState('');
  const [grantQty, setGrantQty] = useState(1);
  const [grantTableKey, setGrantTableKey] = useState<string>('default');
  const [grantNote, setGrantNote] = useState('');
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantFeedback, setGrantFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    if (!tables.some((t) => t.key === grantTableKey)) {
      setGrantTableKey(tables[0]?.key ?? 'default');
    }
  }, [tables, grantTableKey]);

  const loadAudit = async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const data = await dataService.getAdminDropAudit(auditPlatform, 30);
      setAuditData(data);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Failed to load drop audit log.');
    } finally {
      setAuditLoading(false);
    }
  };

  useEffect(() => {
    void loadAudit();
  }, [auditPlatform]);

  const commitTables = (nextTables: DropTableDefinition[]) => {
    const defTable = nextTables.find((t) => t.key === 'default') ?? nextTables[0];
    onPatch({
      tables: nextTables,
      entries: defTable ? defTable.entries : drops.entries,
    });
  };

  const updateActiveTable = (patch: Partial<DropTableDefinition>) => {
    const nextTables = tables.map((t) =>
      t.key === activeTable.key ? { ...t, ...patch } : t
    );
    commitTables(nextTables);
    if (patch.key && patch.key !== activeTable.key) {
      setSelectedTableKey(patch.key);
    }
  };

  const addNewTable = () => {
    if (tables.length >= 20) return;
    let idx = tables.length + 1;
    let key = `chest_${idx}`;
    while (tables.some((t) => t.key === key)) {
      idx += 1;
      key = `chest_${idx}`;
    }
    const created: DropTableDefinition = {
      key,
      label: `Custom Drop ${idx}`,
      description: 'Custom weighted reward table.',
      enabled: true,
      entries: [
        {
          key: 'prize_1',
          label: 'P25 Bonus',
          rewardType: 'bonus_p',
          value: 25,
          weight: 50,
          rarity: 'common',
          enabled: true,
          announceInFeed: false,
        },
      ],
    };
    commitTables([...tables, created]);
    setSelectedTableKey(key);
  };

  const duplicateActiveTable = () => {
    if (tables.length >= 20) return;
    let suffix = 2;
    let key = `${activeTable.key}_copy`.slice(0, 48);
    while (tables.some((t) => t.key === key)) {
      key = `${activeTable.key}_${suffix}`.slice(0, 48);
      suffix += 1;
    }
    const copy: DropTableDefinition = {
      ...JSON.parse(JSON.stringify(activeTable)),
      key,
      label: `${activeTable.label} Copy`.slice(0, 60),
    };
    commitTables([...tables, copy]);
    setSelectedTableKey(key);
  };

  const deleteActiveTable = () => {
    if (activeTable.key === 'default' || tables.length <= 1) return;
    const next = tables.filter((t) => t.key !== activeTable.key);
    commitTables(next);
    setSelectedTableKey(next[0]?.key ?? 'default');
  };

  const handleManualGrant = async () => {
    if (!grantUser.trim() || grantBusy) return;
    setGrantBusy(true);
    setGrantFeedback(null);
    const chosenTable = tables.find((t) => t.key === grantTableKey);
    try {
      const res = await dataService.grantAdminDrop(auditPlatform, {
        userIdentifier: grantUser.trim(),
        quantity: grantQty,
        tableKey: grantTableKey,
        note: grantNote.trim() || undefined,
      });
      setGrantFeedback({
        ok: true,
        msg: `Granted ${res.grantedCount} ${chosenTable?.label ?? 'chest'}${res.grantedCount === 1 ? '' : 's'} to ${res.username}.`,
      });
      setGrantUser('');
      setGrantNote('');
      await loadAudit();
    } catch (err) {
      setGrantFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Failed to grant chest.',
      });
    } finally {
      setGrantBusy(false);
    }
  };

  const activeEntries = activeTable?.entries ?? [];
  const totalEnabledWeight = activeEntries
    .filter((e) => e.enabled && e.weight > 0)
    .reduce((sum, e) => sum + Math.floor(e.weight), 0);

  const updateEntry = (idx: number, patch: Partial<DropTableEntry>) => {
    const next = [...activeEntries];
    next[idx] = { ...next[idx], ...patch };
    updateActiveTable({ entries: next });
  };

  const removeEntry = (idx: number) => {
    updateActiveTable({ entries: activeEntries.filter((_, i) => i !== idx) });
  };

  const addEntry = () => {
    if (activeEntries.length >= 40) return;
    const n = activeEntries.length + 1;
    updateActiveTable({
      entries: [
        ...activeEntries,
        {
          key: `reward_${n}`,
          label: `New Reward ${n}`,
          rewardType: 'bonus_xp',
          value: 25,
          weight: 10,
          rarity: 'common',
          enabled: true,
          announceInFeed: false,
        },
      ],
    });
  };

  const addBonusReward = (entryIdx: number) => {
    const entry = activeEntries[entryIdx];
    const current = entry.bonusRewards ?? [];
    if (current.length >= 5) return;
    const defaultType: DropRewardType = entry.rewardType === 'bonus_xp' ? 'bonus_p' : 'bonus_xp';
    const nextBonus: DropRewardItem = {
      rewardType: defaultType,
      value: defaultType === 'bonus_p' ? 25 : 25,
      label: defaultType === 'bonus_p' ? '+P25' : '+25 XP',
    };
    updateEntry(entryIdx, { bonusRewards: [...current, nextBonus] });
  };

  const updateBonusReward = (entryIdx: number, bIdx: number, patch: Partial<DropRewardItem>) => {
    const entry = activeEntries[entryIdx];
    const next = [...(entry.bonusRewards ?? [])];
    next[bIdx] = { ...next[bIdx], ...patch };
    updateEntry(entryIdx, { bonusRewards: next });
  };

  const removeBonusReward = (entryIdx: number, bIdx: number) => {
    const entry = activeEntries[entryIdx];
    const next = (entry.bonusRewards ?? []).filter((_, i) => i !== bIdx);
    updateEntry(entryIdx, { bonusRewards: next.length > 0 ? next : undefined });
  };

  return (
    <div className="glass-card p-4 rounded-xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
        <div>
          <h4 className="text-xs font-extrabold uppercase text-white inline-flex items-center gap-1.5">
            <Gift size={14} className="text-[#eb008b]" />
            <span>Mystery / Chance Reward Drops</span>
            <InfoHint
              label="Mystery Drops overview info"
              text="Reusable server-side CSPRNG chest engine supporting multiple named drop tables (e.g., Mystery Chest, Points Crate, XP Capsule) and multi-prize combo bundles (e.g., P + XP together). Every roll is audited in drop_audit_log."
            />
          </h4>
          <p className="text-[0.65rem] text-gray-400">
            Multiple configurable chest tables, multi-prize bundles, pool solvency floor alarm, daily/weekly caps &amp; audit log.
          </p>
        </div>
        {!isGlobalScope && (
          <button
            type="button"
            onClick={onToggleOverride}
            className={`text-[0.6rem] uppercase font-extrabold px-2.5 py-1 rounded-lg border transition-colors ${
              overridden
                ? 'text-[#eb008b] border-[#eb008b]/40 bg-[#eb008b]/10'
                : 'text-[#00d4ff] border-[#00d4ff]/30 bg-[#00d4ff]/10'
            }`}
          >
            {overridden ? 'Reset to Global Sync' : `Override on ${selectedPlatform.toUpperCase()}`}
          </button>
        )}
      </div>

      {/* Alarm Banner when pool is below floor or recently breached */}
      {auditData && (auditData.pausedBelowFloor || auditData.recentBreachCount > 0) && (
        <div
          className={`rounded-xl p-3 border flex flex-wrap items-start gap-2.5 text-xs ${
            auditData.pausedBelowFloor
              ? 'bg-red-500/15 border-red-500/50 text-red-200'
              : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
          }`}
        >
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-extrabold uppercase tracking-wider text-[0.7rem]">
              {auditData.pausedBelowFloor
                ? `ALARM: ${auditData.poolKey.toUpperCase()} Pool Below Safety Floor — Drops Paused`
                : `Warning: ${auditData.recentBreachCount} Floor Breach Alert(s) in Last 7 Days`}
            </p>
            <p className="text-[0.7rem] opacity-90">
              Current {auditData.poolKey} balance: <strong className="tabular-nums">P{auditData.poolBalanceP.toLocaleString()}</strong> · Safety floor:{' '}
              <strong className="tabular-nums">P{auditData.poolFloorP.toLocaleString()}</strong>.{' '}
              {auditData.pausedBelowFloor
                ? 'Users see a polite "temporarily refreshing" message and keep their sealed chests until funds are moved into this pool.'
                : 'Recent full-payout drop dipped below the floor; monitor pool liquidity.'}
            </p>
          </div>
        </div>
      )}

      {(isGlobalScope || overridden) && (
        <div className="space-y-4">
          {/* Core Settings */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Default Funding Pool</span>
                <InfoHint
                  label="Drops Funding Pool info"
                  text="Default treasury pool debited when a drop awards Bonus P. Individual drop tables can override this below. Default: Perks Pool."
                />
              </span>
              <select
                value={drops.fundingPool}
                onChange={(e) => onPatch({ fundingPool: e.target.value as 'perks' | 'reserve' })}
                className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
              >
                <option value="perks">Perks Pool</option>
                <option value="reserve">Reserve Pool</option>
              </select>
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Floor Safety Mode</span>
                <InfoHint
                  label="Floor Safety Mode info"
                  text="How drops behave near the pool floor. Pay Full Then Pause (default): pays the full prize if the pool was healthy before opening, fires an admin alarm if it crosses below floor, and pauses new openings until refilled. Reroll Non-Cash: swaps to XP/boost/voucher. Partial/Zero: clamps P to remaining headroom."
                />
              </span>
              <select
                value={drops.floorFallbackMode}
                onChange={(e) => onPatch({ floorFallbackMode: e.target.value as DropFloorFallbackMode })}
                className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
              >
                <option value="pay_full_then_pause">Pay Full Then Pause (Default)</option>
                <option value="reroll_non_cash">Reroll Non-Cash</option>
                <option value="partial_or_zero">Partial / Zero P</option>
              </select>
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Max Opens / Day</span>
                <InfoHint
                  label="Max Drops Opened Per Day info"
                  text="Maximum number of chests one user can open per platform timezone day across all drop tables. Default: 5. Safe range: 1–100. Extra chests stay safely sealed until tomorrow."
                />
              </span>
              <input
                type="number"
                min={1}
                max={100}
                value={drops.maxDropsPerUserPerDay}
                onChange={(e) =>
                  onPatch({ maxDropsPerUserPerDay: parseIntClamped(e.target.value, drops.maxDropsPerUserPerDay, 1, 100) })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none"
              />
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Max Opens / Week</span>
                <InfoHint
                  label="Max Drops Opened Per Week info"
                  text="Maximum number of chests one user can open per platform timezone week across all drop tables. Default: 20. Safe range: 1–500."
                />
              </span>
              <input
                type="number"
                min={1}
                max={500}
                value={drops.maxDropsPerUserPerWeek}
                onChange={(e) =>
                  onPatch({ maxDropsPerUserPerWeek: parseIntClamped(e.target.value, drops.maxDropsPerUserPerWeek, 1, 500) })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none"
              />
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Fallback XP</span>
                <InfoHint
                  label="Fallback XP info"
                  text="Backup XP awarded under Reroll Non-Cash mode when no non-cash entries exist in the selected table. Default: 15 XP. Safe range: 0–10,000 XP."
                />
              </span>
              <input
                type="number"
                min={0}
                max={10000}
                value={drops.fallbackXp}
                onChange={(e) => onPatch({ fallbackXp: parseIntClamped(e.target.value, drops.fallbackXp, 0, 10000) })}
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none"
              />
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Min Feed Payout (P)</span>
                <InfoHint
                  label="Min Drop Feed Payout info"
                  text="Minimum total Bonus P in a single drop outcome that automatically announces on the Live Wins ticker. Default: 50 P. Safe range: 0–1,000,000 P."
                />
              </span>
              <input
                type="number"
                min={0}
                max={1000000}
                value={drops.minFeedPayoutP}
                onChange={(e) => onPatch({ minFeedPayoutP: parseIntClamped(e.target.value, drops.minFeedPayoutP, 0, 1000000) })}
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none"
              />
            </label>

            <div className="flex flex-col justify-end gap-2 sm:col-span-2">
              <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={drops.enabled}
                  onChange={(e) => onPatch({ enabled: e.target.checked })}
                  className="accent-[#00d4ff]"
                />
                <span className="inline-flex items-center gap-1">
                  <span>Drops Engine Enabled</span>
                  <InfoHint
                    label="Drops Engine Enabled info"
                    text="Master switch for granting and opening all drop tables on this platform. Default: Enabled."
                  />
                </span>
              </label>
              <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={drops.emitToActivityFeed}
                  onChange={(e) => onPatch({ emitToActivityFeed: e.target.checked })}
                  className="accent-[#00d4ff]"
                />
                <span className="inline-flex items-center gap-1">
                  <span>Emit Notable Wins to Live Wins Ticker</span>
                  <InfoHint
                    label="Emit Drop Wins to Feed info"
                    text="Broadcasts notable drop wins (flagged Feed or total P ≥ Min Feed Payout) to the Live Wins ticker. Default: Enabled."
                  />
                </span>
              </label>
            </div>
          </div>

          {/* Drop Tables Tabs */}
          <div className="space-y-3 pt-3 border-t border-white/10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[0.65rem] font-extrabold uppercase text-white inline-flex items-center gap-1.5">
                <Layers size={13} className="text-[#00d4ff]" />
                <span>Drop Tables ({tables.length}/20)</span>
                <InfoHint
                  label="Multiple Drop Tables info"
                  text="Create separate reward tables (e.g., Mystery Chest, Points Crate, XP Capsule, High Roller Box). Select which table to award in Level Studio or Manual Chest Grant. Users see that table's exact prizes and odds inside the Open Modal."
                />
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={tables.length >= 20}
                  onClick={addNewTable}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[0.6rem] font-extrabold uppercase bg-[#00d4ff]/15 text-[#00d4ff] border border-[#00d4ff]/35 hover:bg-[#00d4ff]/25 disabled:opacity-40 transition-colors"
                >
                  <Plus size={12} /> New Table
                </button>
                <button
                  type="button"
                  disabled={tables.length >= 20}
                  onClick={duplicateActiveTable}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[0.6rem] font-bold uppercase bg-white/5 text-gray-200 border border-white/15 hover:bg-white/10 disabled:opacity-40 transition-colors"
                >
                  <Copy size={11} /> Duplicate
                </button>
                {activeTable.key !== 'default' && (
                  <button
                    type="button"
                    onClick={deleteActiveTable}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[0.6rem] font-bold uppercase bg-red-500/15 text-red-300 border border-red-400/35 hover:bg-red-500/25 transition-colors"
                  >
                    <Trash2 size={11} /> Delete
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {tables.map((t) => {
                const isActive = t.key === activeTable.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setSelectedTableKey(t.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors inline-flex items-center gap-1.5 ${
                      isActive
                        ? 'bg-[#eb008b]/20 border-[#eb008b]/60 text-white'
                        : 'bg-black/35 border-white/10 text-gray-400 hover:text-white hover:border-white/25'
                    }`}
                  >
                    <span>{t.label}</span>
                    {!t.enabled && (
                      <span className="text-[0.5rem] uppercase px-1 rounded bg-white/10 text-gray-300">Off</span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Active Table Metadata */}
            <div className="bg-black/25 border border-white/10 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <label className="block">
                <span className="text-[0.58rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                  <span>Table Key</span>
                  <InfoHint
                    label="Table Key info"
                    text="Unique identifier used by Level Studio, API triggers, and grant history (lowercase letters, numbers, underscores). The 'default' key cannot be renamed."
                  />
                </span>
                <input
                  type="text"
                  disabled={activeTable.key === 'default'}
                  value={activeTable.key}
                  onChange={(e) => {
                    const nextKey = slugifyKey(e.target.value);
                    if (nextKey && !tables.some((t) => t.key === nextKey && t.key !== activeTable.key)) {
                      updateActiveTable({ key: nextKey });
                    }
                  }}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-gray-200 disabled:opacity-50 outline-none"
                />
              </label>

              <label className="block">
                <span className="text-[0.58rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                  <span>Chest Name</span>
                  <InfoHint
                    label="Chest Name info"
                    text="User-facing title shown on the sealed chest card and inside the Open Chest Modal (e.g., Points Crate, XP Capsule)."
                  />
                </span>
                <input
                  type="text"
                  value={activeTable.label}
                  onChange={(e) => updateActiveTable({ label: e.target.value.slice(0, 60) })}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                />
              </label>

              <label className="block">
                <span className="text-[0.58rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                  <span>Pool Override</span>
                  <InfoHint
                    label="Table Pool Override info"
                    text="Optional treasury pool override for Bonus P prizes rolled from this specific drop table. Leave as Inherit to use the Default Funding Pool."
                  />
                </span>
                <select
                  value={activeTable.fundingPool ?? ''}
                  onChange={(e) =>
                    updateActiveTable({
                      fundingPool: e.target.value ? (e.target.value as 'perks' | 'reserve') : undefined,
                    })
                  }
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                >
                  <option value="">Inherit ({drops.fundingPool})</option>
                  <option value="perks">Perks Pool</option>
                  <option value="reserve">Reserve Pool</option>
                </select>
              </label>

              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={activeTable.enabled}
                    onChange={(e) => updateActiveTable({ enabled: e.target.checked })}
                    className="accent-[#00d4ff]"
                  />
                  <span className="inline-flex items-center gap-1">
                    <span>Table Enabled</span>
                    <InfoHint
                      label="Table Enabled info"
                      text="When unchecked, chests from this table stay safely sealed and show a temporary pause notice until re-enabled."
                    />
                  </span>
                </label>
              </div>

              <label className="block sm:col-span-2 lg:col-span-4">
                <span className="text-[0.58rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                  <span>Description</span>
                  <InfoHint
                    label="Table Description info"
                    text="Short tagline displayed inside the user's Open Chest Modal above the prize odds list."
                  />
                </span>
                <input
                  type="text"
                  value={activeTable.description ?? ''}
                  onChange={(e) => updateActiveTable({ description: e.target.value.slice(0, 180) })}
                  placeholder="e.g., Guaranteed Bonus Points every time you unlock it."
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                />
              </label>
            </div>

            {/* Weighted Entries for Selected Table */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="inline-flex items-center gap-2">
                <span className="text-[0.65rem] font-extrabold uppercase text-white inline-flex items-center gap-1">
                  <span>Entries in {activeTable.label}</span>
                  <InfoHint
                    label="Weighted Drop Entries info"
                    text="Odds = Entry Weight ÷ Total Enabled Weight. Click '+ Prize' on any row to bundle extra prizes (e.g., P50 + 40 XP awarded together in one roll!). Up to 40 entries per table and 5 extra prizes per entry."
                  />
                </span>
                <span
                  className={`text-[0.6rem] font-bold tabular-nums px-2 py-0.5 rounded-full border ${
                    totalEnabledWeight > 0
                      ? 'text-[#00ff88] border-[#00ff88]/30 bg-[#00ff88]/10'
                      : 'text-red-300 border-red-400/40 bg-red-500/15'
                  }`}
                >
                  Total Weight: {totalEnabledWeight}
                </span>
              </div>
              <button
                type="button"
                disabled={activeEntries.length >= 40}
                onClick={addEntry}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[0.6rem] font-extrabold uppercase bg-[#00d4ff]/15 text-[#00d4ff] border border-[#00d4ff]/35 hover:bg-[#00d4ff]/25 disabled:opacity-40 transition-colors"
              >
                <Plus size={12} /> Add Entry
              </button>
            </div>

            {totalEnabledWeight === 0 && (
              <p className="text-[0.68rem] text-red-300">
                Warning: total enabled weight is 0 — chest openings for this table are paused until at least one enabled entry has weight &gt; 0.
              </p>
            )}

            <div className="overflow-x-auto">
              <div className="min-w-[880px] space-y-1.5">
                <div className="grid grid-cols-[1fr_1.3fr_1.25fr_0.65fr_0.55fr_0.65fr_0.55fr_0.75fr_0.4fr_0.4fr_auto] gap-1.5 text-[0.55rem] uppercase font-bold text-gray-500 px-1">
                  <span>Key</span>
                  <span>Label</span>
                  <span>Primary Prize</span>
                  <span>Value</span>
                  <span>Hrs</span>
                  <span>Weight</span>
                  <span>Odds</span>
                  <span>Rarity</span>
                  <span>On</span>
                  <span>Feed</span>
                  <span className="w-20" aria-hidden="true" />
                </div>
                {activeEntries.map((entry, idx) => {
                  const pct =
                    entry.enabled && entry.weight > 0 && totalEnabledWeight > 0
                      ? ((entry.weight / totalEnabledWeight) * 100).toFixed(1)
                      : '0.0';
                  const extras = entry.bonusRewards ?? [];
                  return (
                    <div
                      key={`${activeTable.key}-${entry.key}-${idx}`}
                      className="bg-black/30 border border-white/10 rounded-lg p-1.5 space-y-1.5"
                    >
                      <div className="grid grid-cols-[1fr_1.3fr_1.25fr_0.65fr_0.55fr_0.65fr_0.55fr_0.75fr_0.4fr_0.4fr_auto] gap-1.5 items-center">
                        <input
                          type="text"
                          value={entry.key}
                          onChange={(e) => updateEntry(idx, { key: e.target.value })}
                          title="Unique slug key"
                          className="w-full bg-black/50 border border-white/10 rounded px-1.5 py-1 text-[0.65rem] font-mono text-gray-200 outline-none"
                        />
                        <input
                          type="text"
                          value={entry.label}
                          onChange={(e) => updateEntry(idx, { label: e.target.value })}
                          title="Display label for this outcome"
                          className="w-full bg-black/50 border border-white/10 rounded px-1.5 py-1 text-[0.65rem] text-white outline-none"
                        />
                        <select
                          value={entry.rewardType}
                          onChange={(e) =>
                            updateEntry(idx, {
                              rewardType: e.target.value as DropRewardType,
                              ...(e.target.value === 'boost_24h' && !entry.durationHours ? { durationHours: 24 } : {}),
                            })
                          }
                          className="w-full bg-black/60 border border-white/10 rounded px-1 py-1 text-[0.65rem] text-white outline-none"
                        >
                          {REWARD_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0}
                          max={1000000}
                          value={entry.value}
                          onChange={(e) => updateEntry(idx, { value: parseIntClamped(e.target.value, entry.value, 0, 1000000) })}
                          className="w-full bg-black/50 border border-white/10 rounded px-1.5 py-1 text-[0.65rem] text-white tabular-nums outline-none"
                        />
                        {entry.rewardType === 'boost_24h' ? (
                          <input
                            type="number"
                            min={1}
                            max={168}
                            value={entry.durationHours ?? 24}
                            onChange={(e) =>
                              updateEntry(idx, {
                                durationHours: parseIntClamped(e.target.value, entry.durationHours ?? 24, 1, 168),
                              })
                            }
                            title="Duration in hours (1–168)"
                            className="w-full bg-black/50 border border-white/10 rounded px-1.5 py-1 text-[0.65rem] text-white tabular-nums outline-none"
                          />
                        ) : (
                          <span className="text-[0.6rem] text-gray-600 text-center">—</span>
                        )}
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          value={entry.weight}
                          onChange={(e) => updateEntry(idx, { weight: parseIntClamped(e.target.value, entry.weight, 0, 100000) })}
                          className="w-full bg-black/50 border border-white/10 rounded px-1.5 py-1 text-[0.65rem] text-white tabular-nums outline-none"
                        />
                        <span className="text-[0.65rem] font-bold tabular-nums text-[#00d4ff] text-center">{pct}%</span>
                        <select
                          value={entry.rarity}
                          onChange={(e) => updateEntry(idx, { rarity: e.target.value as DropRarity })}
                          className="w-full bg-black/60 border border-white/10 rounded px-1 py-1 text-[0.65rem] text-white outline-none"
                        >
                          {RARITY_OPTIONS.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                        <div className="flex justify-center">
                          <input
                            type="checkbox"
                            checked={entry.enabled}
                            onChange={(e) => updateEntry(idx, { enabled: e.target.checked })}
                            aria-label={`Enable ${entry.label}`}
                            className="accent-[#00d4ff]"
                          />
                        </div>
                        <div className="flex justify-center">
                          <input
                            type="checkbox"
                            checked={Boolean(entry.announceInFeed)}
                            onChange={(e) => updateEntry(idx, { announceInFeed: e.target.checked })}
                            aria-label={`Announce ${entry.label} on feed`}
                            className="accent-[#eb008b]"
                          />
                        </div>
                        <div className="flex items-center gap-1 justify-end w-20">
                          <button
                            type="button"
                            disabled={extras.length >= 5}
                            onClick={() => addBonusReward(idx)}
                            title="Bundle an extra prize with this drop (e.g., P + XP together)"
                            className="px-1.5 py-0.5 rounded text-[0.55rem] font-extrabold uppercase bg-[#b500ff]/20 text-[#e09bff] border border-[#b500ff]/40 hover:bg-[#b500ff]/30 disabled:opacity-30 transition-colors"
                          >
                            +Prize
                          </button>
                          <button
                            type="button"
                            onClick={() => removeEntry(idx)}
                            aria-label={`Remove ${entry.label}`}
                            className="w-6 h-6 inline-flex items-center justify-center rounded text-gray-400 hover:text-[#eb008b] hover:bg-[#eb008b]/15 transition-colors"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>

                      {/* Bundled extra prizes */}
                      {extras.length > 0 && (
                        <div className="pl-4 border-l-2 border-[#b500ff]/40 space-y-1">
                          {extras.map((br, bIdx) => (
                            <div
                              key={bIdx}
                              className="flex flex-wrap items-center gap-1.5 bg-[#b500ff]/10 rounded px-2 py-1 text-[0.62rem]"
                            >
                              <span className="font-extrabold uppercase text-[#e09bff] shrink-0">+ Also Grants</span>
                              <select
                                value={br.rewardType}
                                onChange={(e) =>
                                  updateBonusReward(idx, bIdx, {
                                    rewardType: e.target.value as DropRewardType,
                                    ...(e.target.value === 'boost_24h' && !br.durationHours ? { durationHours: 24 } : {}),
                                  })
                                }
                                className="bg-black/60 border border-white/10 rounded px-1.5 py-0.5 text-[0.62rem] text-white outline-none"
                              >
                                {REWARD_TYPE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="number"
                                min={0}
                                max={1000000}
                                value={br.value}
                                onChange={(e) =>
                                  updateBonusReward(idx, bIdx, {
                                    value: parseIntClamped(e.target.value, br.value, 0, 1000000),
                                  })
                                }
                                className="w-20 bg-black/50 border border-white/10 rounded px-1.5 py-0.5 text-[0.62rem] text-white tabular-nums outline-none"
                              />
                              {br.rewardType === 'boost_24h' && (
                                <input
                                  type="number"
                                  min={1}
                                  max={168}
                                  value={br.durationHours ?? 24}
                                  onChange={(e) =>
                                    updateBonusReward(idx, bIdx, {
                                      durationHours: parseIntClamped(e.target.value, br.durationHours ?? 24, 1, 168),
                                    })
                                  }
                                  title="Duration hours"
                                  className="w-14 bg-black/50 border border-white/10 rounded px-1.5 py-0.5 text-[0.62rem] text-white tabular-nums outline-none"
                                />
                              )}
                              <input
                                type="text"
                                value={br.label ?? ''}
                                onChange={(e) =>
                                  updateBonusReward(idx, bIdx, { label: e.target.value.slice(0, 60) || undefined })
                                }
                                placeholder="Optional label (e.g. +40 XP)"
                                className="flex-1 min-w-[120px] bg-black/50 border border-white/10 rounded px-1.5 py-0.5 text-[0.62rem] text-white outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => removeBonusReward(idx, bIdx)}
                                aria-label="Remove bundled prize"
                                className="w-5 h-5 inline-flex items-center justify-center rounded text-gray-400 hover:text-[#eb008b]"
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manual Grant Chest & Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-3 border-t border-white/10">
        <div className="bg-black/30 border border-white/10 rounded-xl p-3 space-y-2.5">
          <div className="flex items-center gap-1.5">
            <Send size={13} className="text-[#00d4ff]" />
            <h5 className="text-[0.68rem] font-extrabold uppercase text-white">Grant Sealed Chest</h5>
            <InfoHint
              label="Manual Chest Grant info"
              text={`Manually issues 1–10 sealed chests from any configured drop table to a user on ${auditPlatform.toUpperCase()}. Respects eligibility rules and writes an audit record.`}
            />
          </div>
          <input
            type="text"
            value={grantUser}
            onChange={(e) => setGrantUser(e.target.value)}
            placeholder="Username, email, or user ID"
            className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
          />
          <select
            value={grantTableKey}
            onChange={(e) => setGrantTableKey(e.target.value)}
            aria-label="Chest drop table"
            className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
          >
            {tables.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label} ({t.key}){!t.enabled ? ' — Off' : ''}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-[72px_1fr] gap-2">
            <input
              type="number"
              min={1}
              max={10}
              value={grantQty}
              onChange={(e) => setGrantQty(parseIntClamped(e.target.value, grantQty, 1, 10))}
              title="Quantity (1–10)"
              className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white tabular-nums outline-none"
            />
            <input
              type="text"
              value={grantNote}
              onChange={(e) => setGrantNote(e.target.value)}
              placeholder="Reason / note (optional)"
              className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
            />
          </div>
          <button
            type="button"
            disabled={!grantUser.trim() || grantBusy}
            onClick={handleManualGrant}
            className="w-full bg-[#eb008b] hover:bg-[#b500ff] disabled:opacity-40 text-white py-2 rounded-lg text-[0.68rem] font-extrabold uppercase tracking-wider transition-colors"
          >
            {grantBusy ? 'Granting...' : 'Grant Sealed Chest'}
          </button>
          {grantFeedback && (
            <p className={`text-[0.65rem] ${grantFeedback.ok ? 'text-[#00ff88]' : 'text-red-300'}`}>
              {grantFeedback.msg}
            </p>
          )}
        </div>

        <div className="lg:col-span-2 bg-black/30 border border-white/10 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.68rem] font-extrabold uppercase text-white inline-flex items-center gap-1.5">
              <span>Recent Drop Audit Log ({auditPlatform.toUpperCase()})</span>
              <InfoHint
                label="Drop Audit Log info"
                text="Immutable server log of chest grants, opens, table keys, CSPRNG ticket indices, bundles, blocks, and pool floor breach alarms."
              />
            </span>
            <button
              type="button"
              onClick={() => void loadAudit()}
              disabled={auditLoading}
              className="inline-flex items-center gap-1 text-[0.6rem] uppercase font-bold text-[#00d4ff] hover:text-white transition-colors"
            >
              <RefreshCw size={11} className={auditLoading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
          {auditData && (
            <p className="text-[0.62rem] text-gray-400 tabular-nums">
              Live {auditData.poolKey} pool: <strong className="text-white">P{auditData.poolBalanceP.toLocaleString()}</strong> · Floor:{' '}
              <strong className="text-white">P{auditData.poolFloorP.toLocaleString()}</strong>
            </p>
          )}
          {auditError && <p className="text-[0.65rem] text-red-300">{auditError}</p>}
          <div className="max-h-48 overflow-y-auto space-y-1">
            {auditData && auditData.logs.length === 0 && (
              <p className="text-[0.65rem] text-gray-500 italic py-3 text-center">No drop audit events yet.</p>
            )}
            {auditData?.logs.map((log) => (
              <div
                key={log.id}
                className={`text-[0.62rem] rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 border ${
                  log.action === 'pool_floor_breached'
                    ? 'bg-red-500/15 border-red-500/40 text-red-200'
                    : 'bg-white/[0.03] border-white/5 text-gray-300'
                }`}
              >
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="font-extrabold uppercase text-white">{log.action.replace(/_/g, ' ')}</span>
                  <span className="px-1.5 py-0.2 rounded bg-white/10 font-mono text-[0.55rem] text-gray-200">
                    {log.tableKey}
                  </span>
                  <span className="text-gray-400">· {log.username || log.userId.slice(0, 8)}</span>
                  {log.rolledEntryKey && <span className="font-mono text-[#00d4ff]">{log.rolledEntryKey}</span>}
                  {log.awardedValue !== null && log.rewardType && (
                    <span className="text-[#00ff88] tabular-nums">
                      ({log.rewardType}: {log.awardedValue})
                    </span>
                  )}
                  {log.rngTicket !== null && <span className="text-gray-500 tabular-nums">#{log.rngTicket}</span>}
                </div>
                <span className="text-gray-500 tabular-nums shrink-0">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
