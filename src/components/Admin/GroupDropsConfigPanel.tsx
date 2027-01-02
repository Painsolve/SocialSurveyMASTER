import { useEffect, useState } from 'react';
import { RefreshCw, Target, Zap } from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  DropTableDefinition,
  GroupDropCycle,
  GroupDropEligibleMode,
  SocialGroupDropConfig,
} from '../../types';
import InfoHint from './InfoHint';

interface GroupDropsConfigPanelProps {
  isGlobalScope: boolean;
  selectedPlatform: string;
  overridden: boolean;
  groupDrops: SocialGroupDropConfig;
  dropTables: DropTableDefinition[];
  onToggleOverride: () => void;
  onPatch: (patch: Partial<SocialGroupDropConfig>) => void;
}

function parseIntClamped(raw: string, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export default function GroupDropsConfigPanel({
  isGlobalScope,
  selectedPlatform,
  overridden,
  groupDrops,
  dropTables,
  onToggleOverride,
  onPatch,
}: GroupDropsConfigPanelProps) {
  const targetPlatform = isGlobalScope ? 'ss' : selectedPlatform;
  const [loading, setLoading] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<{
    enabled: boolean;
    boosterPoolP: number;
    boosterFloorP: number;
    pausedBelowFloor: boolean;
    cooldownUntil: string | null;
    uniqueContributorsInCurrent: number;
    activeCycle: GroupDropCycle | null;
    recentCycles: GroupDropCycle[];
  } | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await dataService.getAdminGroupDrops(targetPlatform);
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Group Drops status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, [targetPlatform]);

  const handleResetCycle = async () => {
    setResetBusy(true);
    setError(null);
    try {
      const res = await dataService.resetAdminGroupDropCycle(targetPlatform);
      setOverview(res.overview);
      setConfirmReset(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset Group Drop cycle.');
    } finally {
      setResetBusy(false);
    }
  };

  const chestOptions =
    dropTables && dropTables.length > 0
      ? dropTables
      : [{ key: 'default', label: 'Mystery Chest' }];

  return (
    <div className="glass-card p-4 rounded-xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
        <div>
          <h4 className="text-xs font-extrabold uppercase text-white flex items-center gap-1.5">
            <Target size={14} className="text-[#00d4ff]" />
            Community Survey Goals (Group Drops)
          </h4>
          <p className="text-[0.65rem] text-gray-400">
            Platform-wide clean survey goal bar that unlocks a timed global boost and optional bonus chests for contributors.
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

      {(isGlobalScope || overridden) && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={groupDrops.enabled}
                onChange={(e) => onPatch({ enabled: e.target.checked })}
                className="accent-[#00d4ff]"
              />
              <span className="inline-flex items-center gap-1">
                <span>Enable Group Drops</span>
                <InfoHint
                  label="Enable Group Drops"
                  text="Turns the platform-wide Community Survey Goal progress bar and automatic global boost unlock on or off."
                />
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Target Clean Surveys</span>
                <InfoHint
                  label="Target Clean Surveys"
                  text="How many eligible clean surveys members must complete across the platform to unlock the global boost (1–100,000)."
                />
              </span>
              <input
                type="number"
                min={1}
                max={100000}
                value={groupDrops.targetCleanSurveys}
                onChange={(e) =>
                  onPatch({ targetCleanSurveys: parseIntClamped(e.target.value, groupDrops.targetCleanSurveys, 1, 100000) })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none focus:border-[#00d4ff]/60"
              />
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Group Boost %</span>
                <InfoHint
                  label="Group Boost Percentage"
                  text="Additive survey payout boost (+1% to +100%) funded from the Booster pool while the Group Drop boost is live."
                />
              </span>
              <input
                type="number"
                min={1}
                max={100}
                value={groupDrops.boostPct}
                onChange={(e) =>
                  onPatch({ boostPct: parseIntClamped(e.target.value, groupDrops.boostPct, 1, 100) })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none focus:border-[#00d4ff]/60"
              />
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Boost Duration (Hours)</span>
                <InfoHint
                  label="Boost Duration Hours"
                  text="Duration (1–336 hours) that the unlocked Group Drop boost remains live before expiring (default 48h)."
                />
              </span>
              <input
                type="number"
                min={1}
                max={336}
                value={groupDrops.boostDurationHours}
                onChange={(e) =>
                  onPatch({
                    boostDurationHours: parseIntClamped(e.target.value, groupDrops.boostDurationHours, 1, 336),
                  })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none focus:border-[#00d4ff]/60"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Eligibility Mode</span>
                <InfoHint
                  label="Eligibility Mode"
                  text="Choose whether only members who contributed clean surveys during the cycle receive the boost, or all socially eligible members."
                />
              </span>
              <select
                value={groupDrops.eligibleMode}
                onChange={(e) =>
                  onPatch({ eligibleMode: e.target.value as GroupDropEligibleMode })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/60"
              >
                <option value="contributors_only">Contributors Only</option>
                <option value="all_eligible">All Eligible Members</option>
              </select>
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Min User Contributions</span>
                <InfoHint
                  label="Minimum User Contributions"
                  text="Number of clean surveys (1–100) a member must complete in the cycle to qualify for boost & bonus chests."
                />
              </span>
              <input
                type="number"
                min={1}
                max={100}
                value={groupDrops.minUserContributions}
                onChange={(e) =>
                  onPatch({
                    minUserContributions: parseIntClamped(e.target.value, groupDrops.minUserContributions, 1, 100),
                  })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none focus:border-[#00d4ff]/60"
              />
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Cooldown Hours After Boost</span>
                <InfoHint
                  label="Cooldown Hours After Boost"
                  text="Optional pause (0–720 hours) after a boost finishes before the next clean-survey goal cycle begins automatically."
                />
              </span>
              <input
                type="number"
                min={0}
                max={720}
                value={groupDrops.cooldownHoursAfterBoost}
                onChange={(e) =>
                  onPatch({
                    cooldownHoursAfterBoost: parseIntClamped(
                      e.target.value,
                      groupDrops.cooldownHoursAfterBoost,
                      0,
                      720
                    ),
                  })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none focus:border-[#00d4ff]/60"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Bonus Mystery Chests On Unlock (0–3)</span>
                <InfoHint
                  label="Bonus Mystery Chests"
                  text="Optional number of sealed Mystery Chests (0–3) awarded to every qualifying contributor when a goal reaches 100%."
                />
              </span>
              <input
                type="number"
                min={0}
                max={3}
                value={groupDrops.bonusChestCount}
                onChange={(e) => {
                  const nextQty = parseIntClamped(e.target.value, groupDrops.bonusChestCount, 0, 3);
                  onPatch({
                    bonusChestCount: nextQty,
                    bonusChestTableKey: nextQty > 0 ? groupDrops.bonusChestTableKey || 'default' : null,
                  });
                }}
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums outline-none focus:border-[#00d4ff]/60"
              />
            </label>

            <label className="block">
              <span className="text-[0.6rem] uppercase text-gray-400 inline-flex items-center gap-1 mb-1">
                <span>Bonus Chest Table</span>
                <InfoHint
                  label="Bonus Chest Drop Table"
                  text="Select which Mystery Drop chest table contributors receive when Bonus Mystery Chests > 0."
                />
              </span>
              <select
                disabled={groupDrops.bonusChestCount <= 0}
                value={groupDrops.bonusChestTableKey ?? ''}
                onChange={(e) =>
                  onPatch({ bonusChestTableKey: e.target.value ? e.target.value : null })
                }
                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00d4ff]/60 disabled:opacity-45"
              >
                <option value="">None</option>
                {chestOptions.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}

      {/* Live Group Drop Cycle Monitor & Reset */}
      <div className="bg-black/35 border border-white/10 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap size={13} className="text-[#00ff88]" />
            <span className="text-[0.68rem] font-extrabold uppercase text-white">
              Live Cycle Status ({targetPlatform.toUpperCase()})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[0.62rem] font-bold text-gray-300"
            >
              <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#eb008b]/15 hover:bg-[#eb008b]/25 border border-[#eb008b]/35 text-[0.62rem] font-extrabold uppercase text-[#ff85cb]"
              >
                Start Fresh Cycle
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => void handleResetCycle()}
                  className="px-2.5 py-1 rounded-lg bg-[#eb008b] text-white text-[0.62rem] font-extrabold uppercase"
                >
                  {resetBusy ? 'Resetting...' : 'Confirm Reset'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-2 py-1 rounded-lg bg-white/10 text-gray-300 text-[0.62rem] font-bold"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {error && <p className="text-xs text-rose-300">{error}</p>}

        {overview && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="rounded-lg bg-black/40 border border-white/10 p-2.5">
              <span className="text-[0.58rem] uppercase text-gray-400 block">Current Cycle</span>
              <span className="font-extrabold text-white tabular-nums">
                {overview.activeCycle
                  ? `#${overview.activeCycle.cycleNumber} (${overview.activeCycle.status === 'boost_live' ? 'Boost Live' : 'Active'})`
                  : overview.cooldownUntil
                    ? 'Cooldown'
                    : 'Inactive'}
              </span>
            </div>
            <div className="rounded-lg bg-black/40 border border-white/10 p-2.5">
              <span className="text-[0.58rem] uppercase text-gray-400 block">Progress / Contributors</span>
              <span className="font-extrabold text-[#00d4ff] tabular-nums">
                {overview.activeCycle
                  ? `${overview.activeCycle.currentCleanSurveys}/${overview.activeCycle.targetCleanSurveys} (${overview.uniqueContributorsInCurrent} users)`
                  : '—'}
              </span>
            </div>
            <div className="rounded-lg bg-black/40 border border-white/10 p-2.5">
              <span className="text-[0.58rem] uppercase text-gray-400 block">Booster Pool</span>
              <span
                className={`font-extrabold tabular-nums ${
                  overview.pausedBelowFloor ? 'text-amber-300' : 'text-[#00ff88]'
                }`}
              >
                P{overview.boosterPoolP.toLocaleString()} / Floor P{overview.boosterFloorP.toLocaleString()}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
