import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, FileText, ShieldCheck, Swords, Target, Trophy, X } from 'lucide-react';
import type { ArenaSignificantTerms } from '../../types';
import { buildArenaGameRuleSpecs } from './arenaRuleDetails';

interface ArenaEntryModalProps {
  isOpen: boolean;
  terms: ArenaSignificantTerms | null;
  engineReady: boolean;
  hasActiveRoom: boolean;
  canAutoSpawn?: boolean;
  userBalanceP: number;
  submitting: boolean;
  onClose: () => void;
  onConfirmEnter: (acceptedDocIds: string[]) => Promise<void>;
  onOpenLegalDocs?: () => void;
}

export default function ArenaEntryModal({
  isOpen,
  terms,
  engineReady,
  hasActiveRoom,
  canAutoSpawn = false,
  userBalanceP,
  submitting,
  onClose,
  onConfirmEnter,
  onOpenLegalDocs,
}: ArenaEntryModalProps) {
  const [consentChecked, setConsentChecked] = useState(false);

  useEffect(() => {
    if (isOpen && terms) {
      setConsentChecked(!terms.needsConsent);
    }
  }, [isOpen, terms?.tierLabel, terms?.needsConsent]);

  if (typeof document === 'undefined') return null;

  const sym = terms?.currencySymbol || 'P';
  const isSolo = terms?.modeFormat === 'solo_pve_ladder';
  const isDuel = terms?.modeFormat === 'duel_1v1_live' || terms?.modeFormat === 'duel_1v1_async';
  const targetScore = Number(terms?.targetScore ?? 0);
  const soloRewardP = terms ? terms.basePayouts[0]?.prizeP ?? terms.guaranteedPrizeTotalP : 0;
  const soloRewardXp = terms ? Math.max(0, Math.trunc(Number(terms.basePayouts[0]?.prizeXp ?? 0))) : 0;
  const insufficientBalance = terms ? userBalanceP < terms.entryFeeP : false;
  const requiredDocIds = terms ? terms.requiredLegalDocs.map((d) => d.docId) : [];
  const roomAvailable = hasActiveRoom || canAutoSpawn;
  const canConfirm =
    Boolean(terms) && engineReady && roomAvailable && !insufficientBalance && consentChecked && !submitting;

  return (
    <>
      {createPortal(
        <AnimatePresence>
      {isOpen && terms && (
        <div className="fixed inset-0 z-[4600] h-[100dvh] w-screen flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            className="w-full max-w-lg max-h-[92dvh] sm:max-h-[90dvh] flex flex-col rounded-2xl sm:rounded-[24px] bg-[#0f071a] border border-[#00d4ff]/35 shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="shrink-0 px-3.5 sm:px-5 py-3 sm:py-4 border-b border-white/10 flex items-start justify-between gap-3 sm:gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  {isSolo ? (
                    <Target size={16} className="text-[#00ff88]" />
                  ) : isDuel ? (
                    <Swords size={16} className="text-[#eb008b]" />
                  ) : (
                    <Trophy size={16} className="text-[#00d4ff]" />
                  )}
                  <span className="text-[0.65rem] font-extrabold uppercase tracking-widest text-[#00d4ff]">
                    {isSolo
                      ? 'Solo Challenge · Significant Terms'
                      : isDuel
                        ? '1v1 Head-to-Head Duel · Significant Terms'
                        : 'Skill Competition · Significant Terms'}
                  </span>
                </div>
                <h3 className="text-lg font-extrabold text-white">{terms.gameTitle}</h3>
                <p className="text-xs text-gray-400">
                  {terms.modeTitle} · {terms.tierLabel}
                  {!isSolo &&
                    (terms.maxEntriesPerUserBracket === 0
                      ? ' · Unlimited Re-Entries'
                      : terms.maxEntriesPerUserBracket
                        ? ` · Max ${terms.maxEntriesPerUserBracket}/Room`
                        : '')}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-colors shrink-0"
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 p-3 sm:p-5 space-y-2.5 sm:space-y-3 overflow-y-auto text-xs">
              {/* Entry Breakdown */}
              <div className="bg-black/45 border border-white/10 rounded-xl sm:rounded-2xl p-3 sm:p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-[0.65rem] uppercase font-bold text-gray-400">
                  <span>Entry Breakdown</span>
                </div>
                <div className="text-sm font-extrabold text-white tabular-nums">
                  {sym}{terms.prizeShareP} Entry + {sym}{terms.feeShareP} Fee = {sym}{terms.entryFeeP}
                </div>
                <p className="text-[0.68rem] text-gray-400">
                  Your wallet balance: <strong className="text-white tabular-nums">{sym}{userBalanceP.toLocaleString()}</strong>
                  {insufficientBalance && (
                    <span className="text-red-400 ml-2 font-bold tabular-nums">
                      (Need {sym}{(terms.entryFeeP - userBalanceP).toLocaleString()} more)
                    </span>
                  )}
                </p>
              </div>

              {/* Configured Game & Mode Details */}
              {(() => {
                const ruleSpecs = buildArenaGameRuleSpecs({
                  engineType: terms.engineType,
                  gameRules: terms.gameRules,
                  targetScore,
                });
                if (ruleSpecs.length === 0) return null;
                const accentColor = (accent?: string) => {
                  switch (accent) {
                    case 'cyan':
                      return 'text-[#00d4ff]';
                    case 'pink':
                      return 'text-[#eb008b]';
                    case 'green':
                      return 'text-[#00ff88]';
                    case 'amber':
                      return 'text-amber-300';
                    default:
                      return 'text-white';
                  }
                };
                return (
                  <div className="bg-black/45 border border-white/10 rounded-xl sm:rounded-2xl p-3 sm:p-3.5 space-y-2">
                    <span className="text-[0.65rem] uppercase font-bold text-gray-400 block">
                      Game &amp; Mode Details
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {ruleSpecs.map((spec) => (
                        <div
                          key={spec.label}
                          className="rounded-lg bg-white/[0.04] border border-white/10 px-2.5 py-2"
                        >
                          <span className="text-[0.58rem] uppercase font-bold text-gray-400 block">
                            {spec.label}
                          </span>
                          <span className={`text-[0.72rem] font-extrabold tabular-nums block mt-0.5 ${accentColor(spec.accent)}`}>
                            {spec.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Format-Specific Prize / Target Reward */}
              {isSolo ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[0.65rem] uppercase font-bold text-gray-400">
                      Solo Target Reward
                    </span>
                    <span className="text-[0.65rem] text-[#00ff88] font-bold">
                      Solo Challenge (1 Player)
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {soloRewardP > 0 && (
                      <span className="px-3 py-1.5 rounded-xl bg-[#00ff88]/10 border border-[#00ff88]/30 font-extrabold text-[#00ff88] tabular-nums">
                        Target Clear Reward: {sym}{soloRewardP.toLocaleString()}
                      </span>
                    )}
                    {soloRewardXp > 0 && (
                      <span className="px-3 py-1.5 rounded-xl bg-[#eb008b]/10 border border-[#eb008b]/30 font-extrabold text-[#eb008b] tabular-nums">
                        XP Reward: +{soloRewardXp.toLocaleString()} XP
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[0.65rem] uppercase font-bold text-gray-400">
                      {isDuel
                        ? `1v1 Winner Payout (${sym}${terms.guaranteedPrizeTotalP.toLocaleString()} Prize)`
                        : `Guaranteed Fixed Prizes (${sym}${terms.guaranteedPrizeTotalP.toLocaleString()} Base)`}
                    </span>
                    <span className="text-[0.65rem] text-gray-400">
                      {isDuel ? '1v1 Head-to-Head Duel' : `${terms.minEntrants}–${terms.maxEntrants} Players`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {terms.basePayouts.map((p) => {
                      const xp = Math.max(0, Math.trunc(Number(p.prizeXp ?? 0)));
                      const isXpOnly = p.prizeP <= 0 && xp > 0;
                      const label = isDuel
                        ? p.rank === 1
                          ? 'Winner'
                          : p.rank === 2
                            ? 'Runner-Up'
                            : `#${p.rank} Place`
                        : `#${p.rank} Place`;
                      return (
                        <span
                          key={p.rank}
                          className={`px-3 py-1.5 rounded-xl border font-extrabold tabular-nums ${
                            isXpOnly
                              ? 'bg-[#eb008b]/10 border-[#eb008b]/30 text-[#eb008b]'
                              : 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]'
                          }`}
                        >
                          {label}:{' '}
                          {p.prizeP > 0 ? `${sym}${p.prizeP.toLocaleString()}` : ''}
                          {p.prizeP > 0 && xp > 0 ? ' · ' : ''}
                          {xp > 0 ? (
                            <span className={isXpOnly ? '' : 'text-[#eb008b]'}>
                              {xp.toLocaleString()} XP
                            </span>
                          ) : null}
                        </span>
                      );
                    })}
                  </div>
                  {terms.milestoneTables.length > 0 && !isDuel && (
                    <div className="bg-white/5 border border-white/10 rounded-xl p-3 space-y-1">
                      <span className="text-[0.6rem] uppercase font-bold text-[#00d4ff] block">
                        Milestone Prize Escalations
                      </span>
                      {terms.milestoneTables.map((ms, idx) => (
                        <div key={idx} className="text-[0.68rem] text-gray-300 flex justify-between gap-2">
                          <span>{ms.label} ({ms.minEntrants}+ players):</span>
                          <span className="text-[#00ff88] text-right">
                            {ms.payouts
                              .map((r) => {
                                const xp = Math.max(0, Math.trunc(Number(r.prizeXp ?? 0)));
                                const parts = [
                                  r.prizeP > 0 ? `${sym}${r.prizeP}` : '',
                                  xp > 0 ? `${xp} XP` : '',
                                ].filter(Boolean);
                                return `#${r.rank} ${parts.join(' + ')}`;
                              })
                              .join(' · ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Fair Play, Refund & Tie-Breaker / Target Terms */}
              <div className="bg-black/35 border border-white/10 rounded-xl p-3 sm:p-3.5 space-y-1.5 text-[0.7rem] text-gray-300">
                <p>
                  <strong className="text-white">Refund Guarantee:</strong> {terms.refundPolicyText}
                </p>
                {isSolo ? (
                  targetScore > 0 && (
                    <p>
                      <strong className="text-white">Target Goal Rule:</strong> Achieve at least{' '}
                      <span className="text-[#00d4ff] font-bold">{targetScore.toLocaleString()} pts</span>{' '}
                      during your solo run to unlock the{' '}
                      {soloRewardP > 0 && (
                        <span className="text-[#00ff88] font-bold">
                          {sym}{soloRewardP.toLocaleString()}
                        </span>
                      )}
                      {soloRewardP > 0 && soloRewardXp > 0 ? ' + ' : ''}
                      {soloRewardXp > 0 && (
                        <span className="text-[#eb008b] font-bold">
                          +{soloRewardXp.toLocaleString()} XP
                        </span>
                      )}
                      {soloRewardP <= 0 && soloRewardXp <= 0 && (
                        <span className="text-[#00ff88] font-bold">
                          {sym}{soloRewardP.toLocaleString()}
                        </span>
                      )}{' '}
                      payout.
                    </p>
                  )
                ) : (
                  <p>
                    <strong className="text-white">Tie-Breaker Policy:</strong> {terms.tieBreakerText}
                  </p>
                )}
                <p>
                  <strong className="text-white">Disconnect Policy:</strong> {terms.disconnectPolicyText}
                </p>
              </div>

              {/* Engine Pending Notice */}
              {!engineReady && (
                <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-3.5 flex items-start gap-2.5 text-amber-200">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-300" />
                  <div>
                    <div className="font-extrabold uppercase text-[0.68rem]">Game Engine Coming Soon</div>
                    <p className="text-[0.7rem] text-amber-200/85 mt-0.5">
                      Treasury escrow, legal terms, and scoring infrastructure for {terms.gameTitle} are configured and ready. Entry charges remain locked until this game board launches.
                    </p>
                  </div>
                </div>
              )}

              {/* Versioned Legal Consent */}
              <div className="bg-white/5 border border-white/10 rounded-xl p-3 sm:p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.65rem] uppercase font-bold text-gray-300 flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-[#00ff88]" /> Competition Terms &amp; Rules
                  </span>
                  {onOpenLegalDocs && (
                    <button
                      type="button"
                      onClick={onOpenLegalDocs}
                      className="text-[0.65rem] font-bold text-[#00d4ff] hover:underline flex items-center gap-1"
                    >
                      <FileText size={12} /> Read Full Terms
                    </button>
                  )}
                </div>

                {terms.needsConsent ? (
                  <label className="flex items-start gap-2.5 cursor-pointer text-[0.72rem] text-gray-200">
                    <input
                      type="checkbox"
                      checked={consentChecked}
                      onChange={(e) => setConsentChecked(e.target.checked)}
                      className="mt-0.5 accent-[#00ff88]"
                    />
                    <span>
                      I have reviewed and accept the Arena Terms &amp; Conditions and competition rules (
                      {terms.requiredLegalDocs.map((d) => `v${d.version}`).join(', ')}).
                    </span>
                  </label>
                ) : (
                  <div className="flex items-center gap-2 text-[0.7rem] text-[#00ff88]">
                    <CheckCircle2 size={14} /> Latest Arena Terms &amp; Rules accepted.
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="shrink-0 px-3 sm:px-5 py-3 sm:py-3.5 border-t border-white/10 grid grid-cols-[auto_1fr] sm:flex sm:items-center sm:justify-end gap-2 sm:gap-3 bg-black/30">
              <button
                type="button"
                onClick={onClose}
                className="px-4 min-h-[44px] py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-bold uppercase text-gray-300 hover:text-white whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={() => onConfirmEnter(requiredDocIds)}
                className="w-full sm:w-auto px-3.5 sm:px-5 min-h-[44px] py-2.5 rounded-xl bg-[#00ff88] disabled:bg-white/10 disabled:text-gray-500 text-black text-[0.7rem] sm:text-xs font-extrabold uppercase tracking-wide sm:tracking-wider transition-colors tabular-nums whitespace-nowrap flex items-center justify-center"
              >
                <span className="truncate">
                  {!engineReady
                    ? 'Coming Soon'
                    : !roomAvailable
                      ? 'No Open Room'
                      : insufficientBalance
                        ? `Insufficient ${sym}`
                        : submitting
                          ? 'Starting...'
                          : isDuel
                            ? `Hold ${sym}${terms.entryFeeP} & Duel`
                            : `Hold ${sym}${terms.entryFeeP} & Start`}
                </span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
      )}
    </>
  );
}

