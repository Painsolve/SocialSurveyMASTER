import { useCallback, useEffect, useState } from 'react';
import { Award, Edit3, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  BadgeCutoffRounding,
  BadgeDefinition,
  BadgePercentileMetric,
  BadgeRules,
  BadgeSourceType,
  BadgeTier,
  BadgeWindow,
} from '../../types';
import InfoHint from './InfoHint';

interface BadgeManagerPanelProps {
  selectedPlatform: string;
  isGlobalScope: boolean;
  onNotify?: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

const TIER_OPTIONS: BadgeTier[] = ['bronze', 'silver', 'gold', 'mythic'];
const SOURCE_OPTIONS: Array<{ value: BadgeSourceType; label: string }> = [
  { value: 'custom', label: 'Custom / Manual' },
  { value: 'level', label: 'Level Reward' },
  { value: 'perk', label: 'Perk Reward' },
  { value: 'arena', label: 'Arena Reward' },
  { value: 'podium', label: 'Leaderboard Podium' },
  { value: 'streak', label: 'Survey Streak' },
  { value: 'percentile', label: 'Top % Earner' },
  { value: 'group_drop', label: 'Group Drop' },
];

const WINDOW_OPTIONS: Array<{ value: BadgeWindow; label: string; short: string }> = [
  { value: 'lifetime', label: 'Lifetime', short: 'Lifetime' },
  { value: 'rolling_30d', label: 'Rolling 30 Days', short: '30d' },
  { value: 'rolling_7d', label: 'Rolling 7 Days', short: '7d' },
];

const METRIC_OPTIONS: Array<{ value: BadgePercentileMetric; label: string }> = [
  { value: 'earnings', label: 'Earnings' },
  { value: 'surveys', label: 'Surveys' },
];

const ROUNDING_OPTIONS: Array<{ value: BadgeCutoffRounding; label: string }> = [
  { value: 'ceil', label: 'Round Up (ceil)' },
  { value: 'floor', label: 'Round Down (floor)' },
];

const WINDOW_SHORT: Record<BadgeWindow, string> = {
  lifetime: 'Lifetime',
  rolling_30d: '30d',
  rolling_7d: '7d',
};

const TIER_PILL: Record<BadgeTier, string> = {
  bronze: 'bg-amber-900/30 text-amber-200 border-amber-600/40',
  silver: 'bg-slate-400/15 text-slate-100 border-slate-300/35',
  gold: 'bg-yellow-500/15 text-yellow-200 border-yellow-400/45',
  mythic: 'bg-[#eb008b]/20 text-[#ff9ad7] border-[#eb008b]/50',
};

const SOURCE_LABEL = Object.fromEntries(SOURCE_OPTIONS.map((o) => [o.value, o.label])) as Record<
  BadgeSourceType,
  string
>;

function defaultRulesForSource(sourceType: BadgeSourceType, existing?: BadgeRules): BadgeRules {
  if (sourceType === 'streak') {
    return { window: existing?.window ?? 'lifetime' };
  }
  if (sourceType === 'percentile') {
    return {
      window: existing?.window ?? 'lifetime',
      percentilePct: existing?.percentilePct ?? 10,
      metric: existing?.metric ?? 'earnings',
      minPoolSize: existing?.minPoolSize ?? 5,
      minSurveys: existing?.minSurveys ?? 1,
      rounding: existing?.rounding ?? 'ceil',
    };
  }
  if (sourceType === 'podium') {
    return { matchAnyPodium: Boolean(existing?.matchAnyPodium) };
  }
  return {};
}

function formatRuleSummary(b: BadgeDefinition): string | null {
  const r = b.rules ?? {};
  if (b.sourceType === 'streak') {
    const win = WINDOW_SHORT[r.window ?? 'lifetime'];
    return `Target: ${b.target} (${win})`;
  }
  if (b.sourceType === 'percentile') {
    const pct = r.percentilePct ?? 10;
    const win = WINDOW_SHORT[r.window ?? 'lifetime'];
    const metric = r.metric === 'surveys' ? 'Surveys' : 'Earnings';
    const minPool = r.minPoolSize ?? 5;
    const minSurv = r.minSurveys ?? 1;
    const round = r.rounding === 'floor' ? 'floor' : 'ceil';
    return `Top ${pct}% · ${win} · ${metric} · Pool≥${minPool} · Surveys≥${minSurv} · ${round}`;
  }
  if (b.sourceType === 'group_drop') {
    return `Cycles: ${b.target}`;
  }
  if (b.sourceType === 'podium') {
    return r.matchAnyPodium ? `Any podium ×${b.target}` : `Matched ×${b.target}`;
  }
  return null;
}

interface DraftBadgeForm {
  badgeKey: string;
  title: string;
  description: string;
  tier: BadgeTier;
  sourceType: BadgeSourceType;
  target: number;
  rules: BadgeRules;
  isActive: boolean;
}

const EMPTY_FORM: DraftBadgeForm = {
  badgeKey: '',
  title: '',
  description: '',
  tier: 'silver',
  sourceType: 'custom',
  target: 1,
  rules: {},
  isActive: true,
};

export default function BadgeManagerPanel({
  selectedPlatform,
  isGlobalScope,
  onNotify,
}: BadgeManagerPanelProps) {
  const [badges, setBadges] = useState<BadgeDefinition[]>([]);
  const [loading, setLoading] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<'all' | BadgeSourceType>('all');
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<DraftBadgeForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const notify = (msg: string, type: 'success' | 'error' = 'success') => {
    setFeedback({ kind: type, text: msg });
    onNotify?.(msg, type);
  };

  const loadBadges = useCallback(async () => {
    if (isGlobalScope) return;
    setLoading(true);
    try {
      const res = await dataService.getAdminBadges(selectedPlatform);
      setBadges(res.badges);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to load badge definitions.',
      });
    } finally {
      setLoading(false);
    }
  }, [selectedPlatform, isGlobalScope]);

  useEffect(() => {
    void loadBadges();
  }, [loadBadges]);

  if (isGlobalScope) {
    return (
      <div className="glass-card p-4 rounded-xl space-y-2 border border-white/10">
        <div className="flex items-center gap-2">
          <Award size={15} className="text-[#eb008b]" />
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
            Badge Catalog Manager
          </h3>
          <InfoHint
            label="Badge Catalog scope info"
            text="Switch to a specific platform (e.g., SS) to create, edit, disable, or delete badges used across Profiles, Leaderboards, Levels, Perks, and Arena."
          />
        </div>
        <p className="text-xs text-gray-400">
          Select a specific platform override scope above to manage its badge definitions.
        </p>
      </div>
    );
  }

  const startCreate = () => {
    setEditingKey(null);
    setCreating(true);
    setForm(EMPTY_FORM);
    setFeedback(null);
  };

  const startEdit = (b: BadgeDefinition) => {
    setCreating(false);
    setEditingKey(b.badgeKey);
    setForm({
      badgeKey: b.badgeKey,
      title: b.title,
      description: b.description,
      tier: b.tier,
      sourceType: b.sourceType,
      target: b.target,
      rules: defaultRulesForSource(b.sourceType, b.rules),
      isActive: b.isActive,
    });
    setFeedback(null);
  };

  const cancelForm = () => {
    setCreating(false);
    setEditingKey(null);
    setForm(EMPTY_FORM);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const normalizedRules = defaultRulesForSource(form.sourceType, form.rules);
      if (creating) {
        const res = await dataService.createAdminBadge(selectedPlatform, {
          badgeKey: form.badgeKey.trim().toLowerCase(),
          title: form.title.trim(),
          description: form.description.trim(),
          tier: form.tier,
          sourceType: form.sourceType,
          target: form.target,
          rules: normalizedRules,
          isActive: form.isActive,
        });
        notify(`Created badge "${res.badge.title}".`, 'success');
      } else if (editingKey) {
        const res = await dataService.updateAdminBadge(selectedPlatform, editingKey, {
          title: form.title.trim(),
          description: form.description.trim(),
          tier: form.tier,
          sourceType: form.sourceType,
          target: form.target,
          rules: normalizedRules,
          isActive: form.isActive,
        });
        notify(`Updated badge "${res.badge.title}". Existing non-suppressed member badges synced.`, 'success');
      }
      cancelForm();
      await loadBadges();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save badge.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (b: BadgeDefinition) => {
    if (b.isBuiltIn) return;
    try {
      await dataService.deleteAdminBadge(selectedPlatform, b.badgeKey);
      notify(`Deleted badge "${b.title}".`, 'success');
      if (editingKey === b.badgeKey) cancelForm();
      await loadBadges();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete badge.', 'error');
    }
  };

  const filtered =
    sourceFilter === 'all' ? badges : badges.filter((b) => b.sourceType === sourceFilter);

  return (
    <div className="glass-card p-4 rounded-xl space-y-4 border border-[#eb008b]/25">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2">
          <Award size={16} className="text-[#eb008b]" />
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
              <span>Badge Catalog Manager ({badges.length})</span>
              <InfoHint
                label="Badge Catalog Manager info"
                text="Create and edit platform badges shown on member profiles. Badges configured here can be attached as rewards inside Levels, Perks, Arena payout ranks, Leaderboard podiums, or granted manually on a user's profile."
              />
            </h3>
            <p className="text-[0.65rem] text-gray-400">
              Changes to title, tier, or description immediately update all non-suppressed member badges.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | BadgeSourceType)}
            className="bg-black/50 border border-white/15 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none"
          >
            <option value="all">All Sources</option>
            {SOURCE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadBadges()}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300"
            title="Refresh badges"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#eb008b] hover:bg-[#ff2ea8] text-white text-[0.65rem] font-extrabold uppercase"
          >
            <Plus size={12} />
            New Badge
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            feedback.kind === 'success'
              ? 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {(creating || editingKey) && (
        <div className="rounded-xl bg-black/45 border border-[#eb008b]/35 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-[#ff9ad7]">
              {creating ? 'Create New Badge' : `Edit Badge: ${editingKey}`}
            </span>
            <button
              type="button"
              onClick={cancelForm}
              className="text-gray-400 hover:text-white"
              aria-label="Close badge editor"
            >
              <X size={14} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                <span>Badge Slug</span>
                <InfoHint
                  label="Badge Slug info"
                  text="Unique identifier (lowercase letters, numbers, underscores, e.g., arena_champion or lvl_10_veteran)."
                />
              </span>
              <input
                type="text"
                disabled={!creating}
                value={form.badgeKey}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    badgeKey: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''),
                  }))
                }
                placeholder="arena_champion"
                className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white disabled:opacity-55 outline-none focus:border-[#eb008b]/60"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[0.62rem] font-bold uppercase text-gray-400">Title (2–60 chars)</span>
              <input
                type="text"
                maxLength={60}
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="Arena Champion"
                className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#eb008b]/60"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[0.62rem] font-bold uppercase text-gray-400">Tier</span>
              <select
                value={form.tier}
                onChange={(e) => setForm((p) => ({ ...p, tier: e.target.value as BadgeTier }))}
                className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
              >
                {TIER_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                <span>Source / Type</span>
                <InfoHint
                  label="Badge Source Type info"
                  text="Determines whether this badge auto-evaluates using configurable rules below (Streak, Top %, Group Drop, Podium) or is granted explicitly (Level, Perk, Arena, Custom)."
                />
              </span>
              <select
                value={form.sourceType}
                onChange={(e) => {
                  const next = e.target.value as BadgeSourceType;
                  setForm((p) => ({
                    ...p,
                    sourceType: next,
                    rules: defaultRulesForSource(next, p.rules),
                  }));
                }}
                className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
              >
                {SOURCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-2 pt-5 cursor-pointer select-none sm:col-span-2 lg:col-span-2">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))}
                className="w-4 h-4 accent-[#00ff88]"
              />
              <span className="text-xs font-bold text-gray-200">Active (earnable)</span>
            </label>
          </div>

          <div className="rounded-lg bg-black/35 border border-white/10 p-3 space-y-2.5">
            <div className="text-[0.62rem] font-extrabold uppercase tracking-wider text-gray-300">
              Evaluation Rules
            </div>

            {form.sourceType === 'streak' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Target Surveys</span>
                    <InfoHint
                      label="Target Surveys info"
                      text="Minimum completed surveys required inside the selected time window to earn this badge."
                    />
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={form.target}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        target: Math.max(1, Math.trunc(Number(e.target.value) || 1)),
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Time Window</span>
                    <InfoHint
                      label="Streak Time Window info"
                      text="Count surveys over the member's full Lifetime, rolling last 30 days, or rolling last 7 days."
                    />
                  </span>
                  <select
                    value={form.rules.window ?? 'lifetime'}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        rules: { ...p.rules, window: e.target.value as BadgeWindow },
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  >
                    {WINDOW_OPTIONS.map((w) => (
                      <option key={w.value} value={w.value}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {form.sourceType === 'percentile' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Top % Cutoff (1–100)</span>
                    <InfoHint
                      label="Top % Cutoff info"
                      text="Percentage of eligible members who qualify (e.g., 1 for Top 1%, 5 for Top 5%, 10 for Top 10%). Also drives the profile Top X% label."
                    />
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={form.rules.percentilePct ?? 10}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        rules: {
                          ...p.rules,
                          percentilePct: Math.max(1, Math.min(100, Math.trunc(Number(e.target.value) || 1))),
                        },
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Ranking Metric</span>
                    <InfoHint
                      label="Ranking Metric info"
                      text="Choose whether members are ranked by total net Earnings or total completed Surveys."
                    />
                  </span>
                  <select
                    value={form.rules.metric ?? 'earnings'}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        rules: { ...p.rules, metric: e.target.value as BadgePercentileMetric },
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  >
                    {METRIC_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Time Window</span>
                    <InfoHint
                      label="Percentile Time Window info"
                      text="Evaluate rankings across Lifetime history, rolling last 30 days, or rolling last 7 days."
                    />
                  </span>
                  <select
                    value={form.rules.window ?? 'lifetime'}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        rules: { ...p.rules, window: e.target.value as BadgeWindow },
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  >
                    {WINDOW_OPTIONS.map((w) => (
                      <option key={w.value} value={w.value}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Min Eligible Pool</span>
                    <InfoHint
                      label="Min Eligible Pool info"
                      text="Minimum number of ranked members in this platform/window before anyone can receive this Top % badge."
                    />
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={form.rules.minPoolSize ?? 5}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        rules: {
                          ...p.rules,
                          minPoolSize: Math.max(1, Math.trunc(Number(e.target.value) || 1)),
                        },
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Min Surveys</span>
                    <InfoHint
                      label="Min Surveys info"
                      text="Minimum completed surveys a member needs inside the window to qualify for the Top % pool."
                    />
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={form.rules.minSurveys ?? 1}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        rules: {
                          ...p.rules,
                          minSurveys: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                        },
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Cutoff Rounding</span>
                    <InfoHint
                      label="Cutoff Rounding info"
                      text="How rank cutoff (pool × pct / 100) is rounded. Ceil is inclusive (at least 1 winner); Floor is strict."
                    />
                  </span>
                  <select
                    value={form.rules.rounding ?? 'ceil'}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        rules: { ...p.rules, rounding: e.target.value as BadgeCutoffRounding },
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  >
                    {ROUNDING_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {form.sourceType === 'group_drop' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Min Unlocked Cycles</span>
                    <InfoHint
                      label="Min Unlocked Cycles info"
                      text="Number of distinct unlocked or completed Group Drop cycles the member must contribute to."
                    />
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={form.target}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        target: Math.max(1, Math.trunc(Number(e.target.value) || 1)),
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                  />
                </label>
              </div>
            )}

            {form.sourceType === 'podium' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs items-center">
                <label className="space-y-1">
                  <span className="text-[0.62rem] font-bold uppercase text-gray-400 inline-flex items-center gap-1">
                    <span>Min Podium Finishes</span>
                    <InfoHint
                      label="Min Podium Finishes info"
                      text="Number of qualifying leaderboard podium awards required to earn this badge."
                    />
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={form.target}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        target: Math.max(1, Math.trunc(Number(e.target.value) || 1)),
                      }))
                    }
                    className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                  />
                </label>

                <label className="flex items-center gap-2 pt-4 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(form.rules.matchAnyPodium)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        rules: { ...p.rules, matchAnyPodium: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-[#00d4ff]"
                  />
                  <span className="text-xs font-bold text-gray-200 inline-flex items-center gap-1">
                    <span>Match Any Podium Finish</span>
                    <InfoHint
                      label="Match Any Podium info"
                      text="When enabled, counts all podium awards across any leaderboard period instead of only awards matching this exact badge slug."
                    />
                  </span>
                </label>
              </div>
            )}

            {(form.sourceType === 'level' ||
              form.sourceType === 'perk' ||
              form.sourceType === 'arena' ||
              form.sourceType === 'custom') && (
              <p className="text-[0.68rem] text-gray-400">
                Awarded explicitly when attached inside Level Studio, Perk Studio, Arena Studio, or via manual staff grant on a member&apos;s profile.
              </p>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-[0.62rem] font-bold uppercase text-gray-400">Description (4–160 chars)</span>
            <input
              type="text"
              maxLength={160}
              value={form.description}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Won #1 in a Challenge Arena match."
              className="w-full bg-[#0d0d14] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#eb008b]/60"
            />
          </label>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={cancelForm}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-gray-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#00d4ff] hover:bg-[#5ce1ff] text-black text-xs font-extrabold uppercase disabled:opacity-50"
            >
              <Save size={13} />
              {saving ? 'Saving...' : 'Save Badge'}
            </button>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <p className="text-xs text-gray-400 text-center py-4 bg-black/25 rounded-lg border border-white/5">
          {loading ? 'Loading badges...' : 'No badges match this filter.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {filtered.map((b) => (
            <div
              key={b.badgeKey}
              className={`rounded-xl border p-3 flex items-start justify-between gap-2.5 ${
                b.isActive ? 'bg-black/40 border-white/10' : 'bg-black/25 border-white/5 opacity-70'
              }`}
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-extrabold text-white truncate">{b.title}</span>
                  <span
                    className={`text-[0.52rem] font-extrabold uppercase px-1.5 py-0.5 rounded border ${TIER_PILL[b.tier]}`}
                  >
                    {b.tier}
                  </span>
                  {!b.isActive && (
                    <span className="text-[0.5rem] font-extrabold uppercase px-1.5 py-0.5 rounded bg-white/10 text-gray-400">
                      Off
                    </span>
                  )}
                </div>
                <p className="text-[0.68rem] text-gray-400 leading-snug">{b.description}</p>
                <div className="flex flex-wrap items-center gap-2 text-[0.6rem] text-gray-500 font-mono">
                  <span>{b.badgeKey}</span>
                  <span>·</span>
                  <span className="font-sans text-gray-400">{SOURCE_LABEL[b.sourceType] ?? b.sourceType}</span>
                  {(() => {
                    const summary = formatRuleSummary(b);
                    if (!summary) return null;
                    return (
                      <>
                        <span>·</span>
                        <span className="text-[#00ff88] font-sans">{summary}</span>
                      </>
                    );
                  })()}
                  <span>·</span>
                  <span className="text-[#00d4ff]">{b.earnedCount} earned</span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => startEdit(b)}
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white"
                  title="Edit badge"
                >
                  <Edit3 size={12} />
                </button>
                {!b.isBuiltIn && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(b)}
                    className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-300"
                    title="Delete custom badge"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
