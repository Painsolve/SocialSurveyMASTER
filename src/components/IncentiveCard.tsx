import { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Calendar, CheckCircle2, Circle, Clock, Gift, Lock, ShieldCheck, Target, Trophy, Zap, type LucideIcon } from 'lucide-react';
import { Perk, PerkCriteria } from '../types';

const ICON_MAP: Record<string, LucideIcon> = {
  target: Target,
  calendar: Calendar,
  zap: Zap,
  gift: Gift,
  trophy: Trophy,
};

function formatCriterionValue(c: PerkCriteria, val: number): string {
  const num = c.unit === 'x' ? val.toFixed(2).replace(/\.00$/, '') : val.toLocaleString();
  if (!c.unit) return num;
  if (c.type === 'money' || c.unit === 'P' || c.unit === '$' || c.unit === '£') {
    return `${c.unit}${num}`;
  }
  if (c.unit === 'x' || c.unit === '%') {
    return `${num}${c.unit}`;
  }
  return `${num} ${c.unit}`;
}

interface IncentiveCardProps {
  perk: Perk;
  onClaim: (amount: number, exp: number, perkId: string, data?: any) => void;
  key?: string | number;
}

const Countdown = ({ expiresAt }: { expiresAt: string }) => {
  const [timeLeft, setTimeLeft] = useState<string>('');

  useEffect(() => {
    const target = new Date(expiresAt).getTime();
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const clearTimer = () => {
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleNext = (diff: number) => {
      clearTimer();
      if (cancelled || diff <= 0 || document.visibilityState === 'hidden') return;
      const delay = diff > 24 * 60 * 60 * 1000 ? 60_000 : 1_000;
      timerId = setTimeout(update, delay);
    };

    const update = () => {
      const diff = target - Date.now();
      if (diff <= 0) {
        setTimeLeft('EXPIRED');
        clearTimer();
        return;
      }

      const d = Math.floor(diff / (1000 * 60 * 60 * 24));
      const h = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const m = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const s = Math.floor((diff % (1000 * 60)) / 1000);

      setTimeLeft(d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m ${s}s`);
      scheduleNext(diff);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        update();
      } else {
        clearTimer();
      }
    };

    update();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [expiresAt]);

  return (
    <div className="flex items-center gap-1 text-[0.6rem] font-extrabold text-red-500 uppercase">
      <Clock size={10} />
      <span>Expires in: {timeLeft}</span>
    </div>
  );
};

export default function IncentiveCard({ perk, onClaim }: IncentiveCardProps) {
  const Icon = perk.icon ?? (perk.iconKey ? ICON_MAP[perk.iconKey] : undefined) ?? Gift;
  const hasMinLevelLock = perk.meetsEligibility === false;
  const showOptions = Boolean(perk.options && perk.options.length > 0);

  return (
    <motion.div
      whileHover={{ scale: 1.01 }}
      className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl relative group overflow-hidden flex flex-col h-full"
    >
      {/* Reward Badges */}
      <div className="absolute top-3 right-3 flex flex-col gap-1 items-end">
        {perk.reward > 0 && (
          <span className="bg-[#00ff88]/15 text-[#00ff88] px-2 py-1 rounded-md text-[0.65rem] font-extrabold border border-[#00ff88]/30">
            P{perk.reward.toLocaleString()}
          </span>
        )}
        {perk.exp > 0 && (
          <span className="bg-[#00d4ff]/15 text-[#00d4ff] px-2 py-1 rounded-md text-[0.65rem] font-extrabold border border-[#00d4ff]/30">
            {perk.exp}XP
          </span>
        )}
        {(perk.dropCount ?? 0) > 0 && (
          <span className="bg-[#eb008b]/15 text-[#ff70c0] px-2 py-1 rounded-md text-[0.65rem] font-extrabold border border-[#eb008b]/30">
            +{perk.dropCount}x Chest
          </span>
        )}
      </div>

      {/* Header */}
      <div className="flex items-center gap-3 mb-2 pr-16">
        <div className="bg-[#b500ff]/20 p-2 rounded-lg text-[#b500ff] border border-[#b500ff]/30 shrink-0">
          <Icon size={20} />
        </div>
        <div className="flex flex-col min-w-0">
          <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase leading-tight truncate">
            {perk.title}
          </h3>
          {perk.expiresAt && <Countdown expiresAt={perk.expiresAt} />}
        </div>
      </div>

      <p className="text-[0.7rem] text-gray-400 mb-4">{perk.description}</p>

      {/* Criteria / Progress */}
      <div className="flex-grow space-y-3 mb-4">
        {perk.criteria?.map((c, idx) => {
          const pct = Math.min(100, Math.max(0, (c.current / Math.max(1, c.target)) * 100));
          return (
            <div key={idx} className="space-y-1">
              <div className="flex justify-between text-[0.55rem] uppercase font-bold text-gray-400">
                <span className="flex items-center gap-1">
                  {c.completed && <CheckCircle2 size={10} className="text-[#00ff88]" />}
                  {c.label}
                  {c.requireCleanReplay && (
                    <span title="Fair Play Lock: clean replays only" className="inline-flex items-center text-[#00ff88]/80">
                      <ShieldCheck size={10} />
                    </span>
                  )}
                </span>
                <span className={c.completed ? 'text-[#00ff88]' : 'text-gray-300'}>
                  {formatCriterionValue(c, c.current)} / {formatCriterionValue(c, c.target)}
                </span>
              </div>
              <div className="w-full h-1.5 bg-white/5 rounded-full overflow-hidden">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${pct}%` }}
                  transition={{ duration: 0.6 }}
                  className={`h-full ${c.completed ? 'bg-[#00ff88]' : 'bg-gradient-to-r from-[#b500ff] to-[#00ff88]'}`}
                />
              </div>
            </div>
          );
        })}

        {/* Stamps for Loyalty */}
        {perk.stamps && (
          <div className="space-y-2">
            <div className="flex gap-1.5 flex-wrap justify-between">
              {perk.stamps.map((isStamped, idx) => (
                <div key={idx} className="flex flex-col items-center gap-1">
                  {isStamped ? (
                    <CheckCircle2 size={16} className="text-[#00ff88]" />
                  ) : (
                    <Circle size={16} className="text-white/15" />
                  )}
                  <span className="text-[0.5rem] text-gray-500 font-bold">{idx + 1}</span>
                </div>
              ))}
            </div>
            <span className="text-[0.6rem] text-gray-400 uppercase block text-center font-bold">{perk.label}</span>
          </div>
        )}

        {/* Options for Simple Perks */}
        {showOptions && (
          <div className="grid grid-cols-2 gap-2 mt-2">
            {perk.options!.map((opt) => (
              <motion.button
                key={opt.id}
                disabled={hasMinLevelLock}
                whileHover={hasMinLevelLock ? undefined : { scale: 1.02, backgroundColor: 'rgba(181, 0, 255, 0.2)' }}
                whileTap={hasMinLevelLock ? undefined : { scale: 0.98 }}
                onClick={() => onClaim(perk.reward, perk.exp, perk.id, { optionId: opt.id, value: opt.value })}
                className="p-2 rounded-xl border border-white/10 text-[0.6rem] font-bold uppercase transition-colors text-center disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {opt.label}
              </motion.button>
            ))}
          </div>
        )}
      </div>

      {/* Claim / Progress / Lock Footer */}
      {perk.isClaimable && !showOptions && (
        <motion.button
          whileHover={{ scale: 1.02, backgroundColor: '#00d4ff' }}
          whileTap={{ scale: 0.95, backgroundColor: '#00ff88' }}
          onClick={() => onClaim(perk.reward, perk.exp || 0, perk.id)}
          className="w-full bg-[#00ff88]/90 text-black py-2 rounded-xl font-extrabold text-[0.7rem] transition-colors duration-200 border border-white/10"
        >
          CLAIM{' '}
          {[
            perk.reward > 0 ? `P${perk.reward.toLocaleString()}` : '',
            perk.exp > 0 ? `${perk.exp}XP` : '',
            (perk.dropCount ?? 0) > 0
              ? `${perk.dropCount} MYSTERY CHEST${(perk.dropCount ?? 0) > 1 ? 'S' : ''}`
              : '',
          ]
            .filter(Boolean)
            .join(' + ') || 'REWARD'}
        </motion.button>
      )}

      {!perk.isClaimable && (!showOptions || hasMinLevelLock) && (
        <div className="w-full py-2 px-3 rounded-xl bg-white/5 border border-white/10 text-center flex items-center justify-center gap-1.5 text-[0.65rem] font-extrabold uppercase text-gray-400">
          {hasMinLevelLock && <Lock size={12} className="text-[#eb008b]" />}
          <span>{perk.lockReason || 'In Progress'}</span>
        </div>
      )}
    </motion.div>
  );
}
