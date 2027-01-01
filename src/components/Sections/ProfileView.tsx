import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Award,
  Check,
  Copy,
  Gift,
  Lock,
  Sparkles,
  TrendingUp,
  Unlock,
  Users,
  Zap,
} from 'lucide-react';
import { ApiError, dataService } from '../../services/dataService';
import { RESPONSES } from '../../constants';
import type { MilestonePassNode, MilestonePassResponse, MilestonePassReward, UserProfile } from '../../types';
import DisplayWrapper from '../DisplayWrapper';
import MysteryDropsPanel from '../MysteryDropsPanel';

interface ProfileViewProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onNotify: (message: string, type?: 'success' | 'info' | 'error') => void;
  previewMilestonePass?: MilestonePassResponse;
}

function formatFeatureLabel(featureKey: string): string {
  const clean = featureKey.replace(/^(section|feature)\./, '').replace(/_/g, ' ');
  return clean.replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatRewardAmount(rw: MilestonePassReward): string {
  if (rw.type === 'xp') {
    return `+${rw.amount.toLocaleString()} XP`;
  }
  if (rw.type === 'perk') {
    const pAmt = rw.linkedPerkReward ?? 0;
    const bonus = rw.amount ?? 0;
    const totalP = pAmt + bonus;
    const expAmt = rw.linkedPerkExp ?? 0;
    if (totalP > 0 && expAmt > 0) return `P${totalP.toLocaleString()} · ${expAmt} XP`;
    if (totalP > 0) return `+P${totalP.toLocaleString()}`;
    if (expAmt > 0) return `+${expAmt} XP`;
    return rw.linkedPerkTitle || 'Perk Drop';
  }
  if (rw.type === 'drop') {
    return rw.amount > 1 ? `${rw.amount} Mystery Chests` : 'Mystery Chest';
  }
  return `+P${rw.amount.toLocaleString()}`;
}

export default function ProfileView({ user, onUserUpdated, onNotify, previewMilestonePass }: ProfileViewProps) {
  const prefersReducedMotion = useReducedMotion();
  const [milestonePass, setMilestonePass] = useState<MilestonePassResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [claimingKey, setClaimingKey] = useState<string | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<number>(user.level || 1);
  const [dropsRefreshTick, setDropsRefreshTick] = useState(0);

  const loadMilestonePass = async () => {
    try {
      const data = await dataService.getLevelsPass();
      setMilestonePass(data);
      setSelectedLevel((prev) => (prev >= 1 ? prev : data.levelProgress.level));
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      onNotify(err instanceof Error ? err.message : 'Could not load Milestone Pass progression.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (previewMilestonePass) {
      setMilestonePass(previewMilestonePass);
      setSelectedLevel(previewMilestonePass.levelProgress.level || user.level || 1);
      setLoading(false);
      return;
    }
    loadMilestonePass();
  }, [user.id, user.xp, user.level, previewMilestonePass]);

  const progress = milestonePass?.levelProgress ?? user.levelProgress ?? {
    level: user.level,
    tierTitle: '',
    totalXp: user.xp,
    currentLevelXp: 0,
    nextLevelXp: 250,
    xpIntoLevel: user.xp,
    xpNeededForNext: 250,
    progressPct: Math.min(100, Math.round((user.xp / 250) * 100)),
    levelsEnabled: true,
  };

  const xpRemaining = Math.max(0, progress.nextLevelXp - progress.totalXp);
  const levels = milestonePass?.levels ?? [];
  const activeBonuses = milestonePass?.activeBonuses ?? {
    boostPctBonus: 0,
    referralPctBonus: 0,
    payoutMinDiscountPct: 0,
  };

  const claimableCount = levels.reduce(
    (sum, node) => sum + node.rewards.filter((r) => r.status === 'claimable').length,
    0
  );

  const handleClaimReward = async (levelNumber: number, reward: MilestonePassReward) => {
    const key = `${levelNumber}:${reward.id}`;
    setClaimingKey(key);
    try {
      const res = await dataService.claimLevelReward(levelNumber, reward.id);
      onUserUpdated(res.user);
      setMilestonePass(res.milestonePass);
      const parts: string[] = [];
      if (res.creditedReward > 0) parts.push(`+P${res.creditedReward}`);
      if (res.creditedExp > 0) parts.push(`+${res.creditedExp} XP`);
      if (reward.type === 'drop') {
        parts.push(reward.amount > 1 ? `${reward.amount} Mystery Chests` : 'Mystery Chest');
        setDropsRefreshTick((t) => t + 1);
      }
      onNotify(
        `Level ${levelNumber} reward claimed${parts.length > 0 ? `: ${parts.join(' & ')}` : ''}!`,
        'success'
      );
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      onNotify(err instanceof Error ? err.message : 'Failed to claim Milestone Pass reward.', 'error');
    } finally {
      setClaimingKey(null);
    }
  };

  const selectedNode: MilestonePassNode | undefined =
    levels.find((l) => l.levelNumber === selectedLevel) ??
    levels.find((l) => l.isCurrent) ??
    levels[0];

  const unlockedCount = levels.filter((l) => l.isUnlocked).length;
  const trackFillPct =
    levels.length > 1
      ? Math.min(100, Math.max(0, ((Math.max(1, unlockedCount) - 1) / (levels.length - 1)) * 100))
      : 100;

  const copyReferral = () => {
    navigator.clipboard.writeText(user.referralCode);
    onNotify(RESPONSES.REFERRAL_COPIED, 'success');
  };

  return (
    <div className="space-y-4 sm:space-y-6 mb-5 sm:mb-6">
      {/* Player Identity & XP Progress Hero */}
      <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-xl sm:rounded-2xl bg-gradient-to-br from-[#eb008b] via-[#b500ff] to-[#00d4ff] p-[2px] shrink-0">
              <div className="w-full h-full rounded-[10px] sm:rounded-[14px] bg-[#0a0812] flex flex-col items-center justify-center">
                <span className="text-[0.55rem] font-extrabold uppercase tracking-widest text-[#00d4ff] leading-none">
                  LVL
                </span>
                <span className="text-lg sm:text-2xl font-extrabold tabular-nums text-white leading-tight">
                  {progress.level}
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl font-extrabold text-white truncate">@{user.username}</h2>
                {progress.tierTitle.trim() && (
                  <span className="px-2 py-0.5 rounded-md bg-[#b500ff]/20 border border-[#b500ff]/40 text-[#e9b5ff] text-[0.65rem] font-extrabold uppercase tracking-wider">
                    {progress.tierTitle}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <span className="text-[0.6rem] uppercase font-extrabold tracking-widest text-gray-400 block">
              Total XP Gained
            </span>
            <span className="text-2xl font-extrabold tabular-nums text-[#00d4ff]">
              {progress.totalXp.toLocaleString()} XP
            </span>
          </div>
        </div>

        {/* Next Level Progress Track */}
        <div className="mt-4 sm:mt-5 bg-black/40 border border-white/10 rounded-xl sm:rounded-2xl p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
            <span className="font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
              <TrendingUp size={14} className="text-[#eb008b]" />
              Level {progress.level} &rarr; Level {progress.level + 1}
            </span>
            <span className="tabular-nums text-gray-300">
              <strong className="text-white">{progress.xpIntoLevel.toLocaleString()}</strong> /{' '}
              {progress.xpNeededForNext.toLocaleString()} XP ({progress.progressPct}%)
            </span>
          </div>

          <div className="w-full h-3 bg-white/5 rounded-full overflow-hidden border border-white/10">
            <motion.div
              initial={false}
              animate={{ width: `${progress.progressPct}%` }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="h-full rounded-full bg-gradient-to-r from-[#eb008b] via-[#b500ff] to-[#00d4ff]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5 text-[0.7rem] text-gray-400">
            <span className="tabular-nums">
              {xpRemaining.toLocaleString()} XP needed for Level {progress.level + 1}
            </span>
            <span className="tabular-nums">
              Next milestone at {progress.nextLevelXp.toLocaleString()} total XP
            </span>
          </div>
        </div>

        {/* Active Level Perks & Modifiers Summary */}
        {(activeBonuses.boostPctBonus > 0 ||
          activeBonuses.referralPctBonus > 0 ||
          activeBonuses.payoutMinDiscountPct > 0) && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3 mt-3 sm:mt-4">
            {activeBonuses.boostPctBonus > 0 && (
              <div className="bg-black/35 border border-[#00ff88]/25 rounded-xl px-3 sm:px-3.5 py-2 sm:py-2.5 flex items-center justify-between">
                <span className="text-[0.65rem] font-extrabold uppercase text-gray-300">Level Boost Bonus</span>
                <span className="text-sm font-extrabold tabular-nums text-[#00ff88]">
                  +{activeBonuses.boostPctBonus}%
                </span>
              </div>
            )}
            {activeBonuses.referralPctBonus > 0 && (
              <div className="bg-black/35 border border-[#00d4ff]/25 rounded-xl px-3 sm:px-3.5 py-2 sm:py-2.5 flex items-center justify-between">
                <span className="text-[0.65rem] font-extrabold uppercase text-gray-300">Referral Bonus</span>
                <span className="text-sm font-extrabold tabular-nums text-[#00d4ff]">
                  +{activeBonuses.referralPctBonus}%
                </span>
              </div>
            )}
            {activeBonuses.payoutMinDiscountPct > 0 && (
              <div className="bg-black/35 border border-[#eb008b]/25 rounded-xl px-3 sm:px-3.5 py-2 sm:py-2.5 flex items-center justify-between">
                <span className="text-[0.65rem] font-extrabold uppercase text-gray-300">Cashout Min Discount</span>
                <span className="text-sm font-extrabold tabular-nums text-[#eb008b]">
                  -{activeBonuses.payoutMinDiscountPct}%
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Milestone Pass Unlocks Track */}
      <DisplayWrapper settings={user.displaySettings?.['feature.milestone_pass']}>
      <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-6 space-y-3.5 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
              <Award size={18} className="text-[#eb008b]" />
              Milestone Pass Progression
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">
              Earn XP across surveys and perks to climb tiers, unlock platform features, and claim milestone rewards.
            </p>
          </div>
          {claimableCount > 0 && (
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#eb008b]/20 border border-[#eb008b]/50 text-[#ff85cb] text-xs font-extrabold uppercase tracking-wider tabular-nums">
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full bg-[#00ff88] shadow-[0_0_8px_#00ff88] shrink-0"
              />
              {claimableCount} Ready to Claim
            </span>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="h-44 rounded-2xl bg-white/5 animate-pulse border border-white/10" />
            ))}
          </div>
        ) : !progress.levelsEnabled ? (
          <div className="bg-black/40 border border-white/10 rounded-xl sm:rounded-2xl p-4 sm:p-6 text-center text-xs text-gray-400">
            Level progression is currently paused on this platform. Check back soon for the next Milestone Pass.
          </div>
        ) : levels.length === 0 ? (
          <div className="bg-black/40 border border-white/10 rounded-xl sm:rounded-2xl p-4 sm:p-6 text-center text-xs text-gray-400">
            No Milestone Pass levels have been configured yet.
          </div>
        ) : (
          <>
            {/* Horizontal Milestone Pass Track */}
            <div className="relative overflow-x-auto pb-3">
              <div className="relative min-w-max">
                {/* Connector Track Rail */}
                <div className="absolute top-[22px] left-6 right-6 h-1.5 bg-white/10 rounded-full overflow-hidden pointer-events-none">
                  <div
                    className="h-full bg-gradient-to-r from-[#00ff88] via-[#00d4ff] to-[#eb008b] rounded-full transition-all duration-500"
                    style={{ width: `${trackFillPct}%` }}
                  />
                </div>

                <div className="flex gap-2.5 sm:gap-3.5 items-stretch pt-1">
                  {levels.map((node) => {
                    const isSelected = selectedNode?.levelNumber === node.levelNumber;
                    return (
                      <div
                        key={node.levelNumber}
                        className="w-[220px] sm:w-[250px] shrink-0 flex flex-col items-center"
                      >
                        {/* Level Node Pin */}
                        <button
                          type="button"
                          onClick={() => setSelectedLevel(node.levelNumber)}
                          className={`relative z-10 min-w-[44px] h-[44px] px-3 rounded-full border-2 tabular-nums text-xs font-extrabold flex items-center justify-center gap-1 transition-all ${
                            node.isCurrent
                              ? 'bg-[#eb008b] border-white text-white shadow-[0_0_16px_rgba(235,0,139,0.7)]'
                              : node.hasClaimable
                                ? 'bg-[#00d4ff] border-white text-black shadow-[0_0_12px_rgba(0,212,255,0.6)]'
                                : node.isUnlocked
                                  ? 'bg-[#0b1f18] border-[#00ff88] text-[#00ff88]'
                                  : 'bg-[#0c0c14] border-white/20 text-gray-400 hover:border-white/40'
                          }`}
                        >
                          {node.isUnlocked ? <Unlock size={12} /> : <Lock size={12} />}
                          L{node.levelNumber}
                        </button>

                        {/* Pass Tier Card */}
                        <div
                          onClick={() => setSelectedLevel(node.levelNumber)}
                          className={`mt-2.5 sm:mt-3 w-full flex-1 rounded-xl sm:rounded-2xl border p-3 sm:p-4 flex flex-col justify-between gap-2.5 sm:gap-3 cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[#131022] border-[#00d4ff]/60'
                              : node.isCurrent
                                ? 'bg-[#170b1f] border-[#eb008b]/50'
                                : node.isUnlocked
                                  ? 'bg-black/45 border-[#00ff88]/25 hover:border-[#00ff88]/45'
                                  : 'bg-black/35 border-white/10 hover:border-white/25 opacity-85'
                          }`}
                        >
                          <div className="space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[0.6rem] uppercase font-extrabold tracking-wider text-gray-400 block tabular-nums">
                                  {node.xpRequired.toLocaleString()} XP
                                </span>
                                {node.title.trim() && (
                                  <h4 className="text-sm font-extrabold text-white truncate">{node.title}</h4>
                                )}
                              </div>
                              {node.isCurrent ? (
                                <span className="px-1.5 py-0.5 rounded bg-[#eb008b]/25 border border-[#eb008b]/50 text-[#ff85cb] text-[0.55rem] font-extrabold uppercase shrink-0">
                                  Current
                                </span>
                              ) : node.isUnlocked ? (
                                <span className="px-1.5 py-0.5 rounded bg-[#00ff88]/15 border border-[#00ff88]/30 text-[#00ff88] text-[0.55rem] font-extrabold uppercase shrink-0">
                                  Unlocked
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-gray-400 text-[0.55rem] font-extrabold uppercase shrink-0">
                                  Locked
                                </span>
                              )}
                            </div>

                            {/* Feature Unlocks & Rate Modifiers */}
                            {(node.featureUnlocks.length > 0 ||
                              (node.rateBonuses?.boostPctBonus ?? 0) > 0 ||
                              (node.rateBonuses?.referralPctBonus ?? 0) > 0 ||
                              (node.rateBonuses?.payoutMinDiscountPct ?? 0) > 0) && (
                              <div className="space-y-1.5 border-t border-white/10 pt-2">
                                {node.featureUnlocks.map((u) => (
                                  <div
                                    key={u.featureKey}
                                    className="text-[0.68rem] flex items-center gap-1.5 text-[#00d4ff] font-semibold"
                                  >
                                    <Sparkles size={11} className="shrink-0" />
                                    <span className="truncate">Unlocks {formatFeatureLabel(u.featureKey)}</span>
                                  </div>
                                ))}
                                {(node.rateBonuses?.boostPctBonus ?? 0) > 0 && (
                                  <div className="text-[0.68rem] flex items-center gap-1.5 text-[#00ff88] font-semibold tabular-nums">
                                    <Zap size={11} className="shrink-0" />
                                    +{node.rateBonuses.boostPctBonus}% Survey Boost
                                  </div>
                                )}
                                {(node.rateBonuses?.referralPctBonus ?? 0) > 0 && (
                                  <div className="text-[0.68rem] flex items-center gap-1.5 text-[#00d4ff] font-semibold tabular-nums">
                                    <Users size={11} className="shrink-0" />
                                    +{node.rateBonuses.referralPctBonus}% Referral Rate
                                  </div>
                                )}
                                {(node.rateBonuses?.payoutMinDiscountPct ?? 0) > 0 && (
                                  <div className="text-[0.68rem] flex items-center gap-1.5 text-[#e9b5ff] font-semibold tabular-nums">
                                    <Award size={11} className="shrink-0" />
                                    -{node.rateBonuses.payoutMinDiscountPct}% Cashout Min
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Rewards */}
                            {node.rewards.length > 0 ? (
                              <div className="space-y-2 border-t border-white/10 pt-2.5">
                                {node.rewards.map((rw) => {
                                  const isClaimingThis = claimingKey === `${node.levelNumber}:${rw.id}`;
                                  return (
                                    <div
                                      key={rw.id}
                                      className="bg-black/45 border border-white/10 rounded-xl p-2 sm:p-2.5 space-y-1.5 sm:space-y-2"
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                          <span className="text-[0.7rem] font-bold text-white block truncate">
                                            {rw.title}
                                          </span>
                                          <span className="text-[0.65rem] font-extrabold tabular-nums text-[#00ff88]">
                                            {formatRewardAmount(rw)}
                                          </span>
                                        </div>
                                        <Gift size={13} className="text-[#eb008b] shrink-0 mt-0.5" />
                                      </div>

                                      {rw.status === 'claimable' ? (
                                        <button
                                          type="button"
                                          disabled={isClaimingThis}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleClaimReward(node.levelNumber, rw);
                                          }}
                                          className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-[#eb008b] to-[#b500ff] text-white text-[0.7rem] font-extrabold uppercase tracking-wider hover:opacity-90 disabled:opacity-50 transition-opacity"
                                        >
                                          {isClaimingThis ? 'Claiming...' : 'Claim Reward'}
                                        </button>
                                      ) : rw.status === 'claimed' ? (
                                        <div className="flex items-center gap-1 text-[0.65rem] font-extrabold uppercase text-[#00ff88]">
                                          <Check size={12} /> Claimed
                                        </div>
                                      ) : rw.status === 'auto_granted' ? (
                                        <div className="flex items-center gap-1 text-[0.65rem] font-extrabold uppercase text-[#00d4ff]">
                                          <Check size={12} /> Auto-Granted
                                        </div>
                                      ) : (
                                        <div className="text-[0.62rem] font-bold uppercase text-gray-500">
                                          {rw.grantMode === 'auto_grant' ? 'Auto-granted on unlock' : 'Claimable on unlock'}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              node.featureUnlocks.length === 0 &&
                              !node.rateBonuses?.boostPctBonus &&
                              !node.rateBonuses?.referralPctBonus &&
                              !node.rateBonuses?.payoutMinDiscountPct && (
                                <p className="text-[0.68rem] text-gray-500 border-t border-white/10 pt-2">
                                  Milestone checkpoint
                                </p>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Selected Milestone Inspector */}
            {selectedNode && (
              <div className="bg-black/40 border border-white/10 rounded-xl sm:rounded-2xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                <div>
                  <span className="text-[0.6rem] uppercase font-extrabold tracking-widest text-[#00d4ff] block">
                    Selected Milestone · Level {selectedNode.levelNumber}
                  </span>
                  <span className="text-sm font-extrabold text-white">
                    {selectedNode.title.trim()
                      ? `${selectedNode.title} (${selectedNode.xpRequired.toLocaleString()} XP required)`
                      : `${selectedNode.xpRequired.toLocaleString()} XP required`}
                  </span>
                </div>
                <span className="text-xs text-gray-400 tabular-nums">
                  {selectedNode.isUnlocked
                    ? 'Unlocked on your profile'
                    : `${Math.max(0, selectedNode.xpRequired - progress.totalXp).toLocaleString()} XP remaining`}
                </span>
              </div>
            )}
          </>
        )}
      </div>
      </DisplayWrapper>

      {/* Referral Scheme (moved from Account) */}
      <DisplayWrapper settings={user.displaySettings?.['feature.referral']}>
        <section className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-6">
          <h3 className="text-[#00d4ff] text-sm font-extrabold uppercase tracking-wider mb-3 sm:mb-4">
            Referral Scheme ({user.rates?.referralPct ?? 15}%)
          </h3>
          <div className="bg-black/40 border border-white/10 p-3.5 sm:p-6 rounded-xl sm:rounded-2xl flex flex-col md:flex-row justify-between items-center gap-4 sm:gap-6">
            <div className="flex flex-col items-center md:items-start gap-3">
              <span className="text-[0.9rem] font-extrabold text-[#eb008b] tracking-widest uppercase">
                {user.referralCode}
              </span>
              <motion.button
                type="button"
                whileHover={{ scale: 1.02, backgroundColor: '#b500ff' }}
                whileTap={{ scale: 0.95, backgroundColor: '#eb008b' }}
                onClick={copyReferral}
                className="bg-[#eb008b]/85 text-white px-6 py-2 rounded-xl font-extrabold text-[0.7rem] transition-colors flex items-center gap-2 border border-white/10"
              >
                <Copy size={14} />
                COPY CODE
              </motion.button>
            </div>

            <div className="flex gap-8">
              <div className="text-center md:text-right">
                <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Successful Referrals</span>
                <span className="text-[1.2rem] font-bold text-white tabular-nums">{user.referrals}</span>
              </div>
              <div className="text-center md:text-right">
                <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Commissions Earned</span>
                <span className="text-[1.2rem] font-bold text-[#eb008b] tabular-nums">P{user.commissions}</span>
              </div>
            </div>
          </div>
        </section>
      </DisplayWrapper>

      {/* Mystery Chests & Reward Inventory (Phase 1.5, Tier 1 #3) */}
      <MysteryDropsPanel
        user={user}
        onUserUpdated={onUserUpdated}
        onNotify={onNotify}
        refreshTick={dropsRefreshTick}
      />
    </div>
  );
}
